-- =====================================================
-- Migration 212: Clean up several transactions, or every copy of one, in one step
-- =====================================================
-- Description: Moving several transactions to an envelope, and adding tags to them,
--              saved each one separately, so a problem partway left some of it done.
--              correct_transactions now does both, all together or not at all.
--
--              The duplicate finder could only settle two entries of one account at a
--              time. resolve_duplicate_group settles every copy at once, from any
--              account or none. resolve_duplicate_pair and merge_duplicate_pair stay,
--              because the release before this one still uses them.
--
--              No tables or saved records change here.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Same as migration 153, except that p_patch can also have category_id (null clears the
-- envelope) and add_tag_ids, and that the reply has each record's new revision.
CREATE OR REPLACE FUNCTION public.correct_transactions(p_budget_id bigint,p_operation_id uuid,p_records jsonb,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE receipt public.budget_operations; command jsonb; entry jsonb; tx public.transactions; row_patch jsonb; parts jsonb;
  latest jsonb:='[]'; stale boolean:=false; result jsonb; affected bigint[]:='{}'; categories bigint[]; added bigint[]:='{}';
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  IF p_operation_id IS NULL OR jsonb_typeof(p_records) IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid correction.' USING ERRCODE='22023'; END IF;
  command:=jsonb_build_object('kind','transaction_corrections','records',p_records,'patch',p_patch);
  SELECT * INTO receipt FROM public.budget_operations WHERE account_id=p_budget_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF receipt.user_id<>auth.uid() OR receipt.command<>command THEN RAISE EXCEPTION 'Operation ID already used.' USING ERRCODE='22023'; END IF;
    RETURN receipt.result;
  END IF;
  IF jsonb_array_length(p_records) NOT BETWEEN 1 AND 100 OR p_patch='{}'
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k<>ALL(ARRAY['date','account_id','credit_card_id','transaction_type','is_historical','category_id','add_tag_ids']))
    OR (p_patch ? 'account_id')<>(p_patch ? 'credit_card_id')
    OR (p_patch->>'account_id' IS NOT NULL AND p_patch->>'credit_card_id' IS NOT NULL)
    OR (p_patch ? 'is_historical' AND jsonb_typeof(p_patch->'is_historical')<>'boolean')
    OR (p_patch ? 'transaction_type' AND coalesce(p_patch->>'transaction_type','') NOT IN ('income','expense'))
    OR (p_patch ? 'date' AND (jsonb_typeof(p_patch->'date')<>'string' OR p_patch->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
    OR (p_patch ? 'category_id' AND jsonb_typeof(p_patch->'category_id') NOT IN ('number','null'))
    OR (p_patch ? 'add_tag_ids' AND jsonb_typeof(p_patch->'add_tag_ids')<>'array')
    OR (SELECT count(DISTINCT (value->>'id')::bigint) FROM jsonb_array_elements(p_records))<>jsonb_array_length(p_records) THEN
    RAISE EXCEPTION 'Invalid correction fields or selection.' USING ERRCODE='22023'; END IF;
  -- Transaction dates are stored as text; validate the calendar date here too.
  IF p_patch ? 'date' THEN
    IF to_char((p_patch->>'date')::date,'YYYY-MM-DD')<>p_patch->>'date' THEN
      RAISE EXCEPTION 'Invalid calendar date.' USING ERRCODE='22007'; END IF;
  END IF;
  IF p_patch->>'category_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.categories c WHERE c.id=(p_patch->>'category_id')::bigint
    AND c.account_id=p_budget_id AND NOT coalesce(c.is_buffer,false) AND NOT coalesce(c.is_archived,false)) THEN
    RAISE EXCEPTION 'Choose an envelope in this budget.' USING ERRCODE='22023'; END IF;
  IF p_patch ? 'add_tag_ids' THEN
    added:=ARRAY(SELECT DISTINCT t::bigint FROM jsonb_array_elements_text(p_patch->'add_tag_ids') t);
    IF cardinality(added) NOT BETWEEN 1 AND 100 OR (SELECT count(*) FROM public.tags WHERE account_id=p_budget_id AND id=ANY(added))<>cardinality(added) THEN
      RAISE EXCEPTION 'Choose tags in this budget.' USING ERRCODE='22023'; END IF;
  END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(p_records) ORDER BY (value->>'id')::bigint LOOP
    IF coalesce((entry->>'id')::bigint,0)<=0 OR entry->>'revision' IS NULL THEN RAISE EXCEPTION 'Missing record version.' USING ERRCODE='22023'; END IF;
    SELECT * INTO tx FROM public.transactions WHERE id=(entry->>'id')::bigint AND budget_account_id=p_budget_id FOR UPDATE;
    IF NOT FOUND THEN stale:=true;
    ELSE
      IF tx.revision<>(entry->>'revision')::uuid THEN stale:=true; END IF;
      latest:=latest||jsonb_build_array(to_jsonb(tx)||jsonb_build_object('splits',(
        SELECT coalesce(jsonb_agg(to_jsonb(s)||jsonb_build_object('category_name',c.name,
          'tags',(SELECT coalesce(jsonb_agg(g),'[]') FROM public.transaction_tags tt JOIN public.tags g ON g.id=tt.tag_id WHERE tt.split_id=s.id)) ORDER BY s.id),'[]')
        FROM public.transaction_splits s JOIN public.categories c ON c.id=s.category_id WHERE s.transaction_id=tx.id),
        'tags',(SELECT coalesce(jsonb_agg(g),'[]') FROM public.transaction_tags tt JOIN public.tags g ON g.id=tt.tag_id WHERE tt.transaction_id=tx.id AND tt.split_id IS NULL)));
    END IF;
  END LOOP;
  IF stale THEN RETURN jsonb_build_object('status','conflict','latest',latest); END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(p_records) ORDER BY (value->>'id')::bigint LOOP
    SELECT * INTO STRICT tx FROM public.transactions WHERE id=(entry->>'id')::bigint;
    row_patch:=p_patch-'category_id'-'add_tag_ids';
    IF p_patch ? 'category_id' THEN
      IF p_patch->>'category_id' IS NULL THEN parts:='[]';
      -- Parts with their own tags stay separate in the new envelope, so each tag keeps its amount.
      ELSIF EXISTS(SELECT 1 FROM public.transaction_tags WHERE transaction_id=tx.id AND split_id IS NOT NULL) THEN
        SELECT jsonb_agg(jsonb_build_object('category_id',p_patch->'category_id','amount',s.amount,
          'tag_ids',(SELECT coalesce(jsonb_agg(tt.tag_id),'[]') FROM public.transaction_tags tt WHERE tt.split_id=s.id)) ORDER BY s.id)
        INTO parts FROM public.transaction_splits s WHERE s.transaction_id=tx.id;
      ELSE parts:=jsonb_build_array(jsonb_build_object('category_id',p_patch->'category_id','amount',tx.total_amount)); END IF;
      row_patch:=row_patch||jsonb_build_object('splits',parts);
    END IF;
    IF cardinality(added)>0 THEN
      -- A tag on a part is on the whole transaction once its part is gone.
      row_patch:=row_patch||jsonb_build_object('tag_ids',(SELECT jsonb_agg(DISTINCT x) FROM (SELECT unnest(added) x UNION SELECT tag_id FROM public.transaction_tags
        WHERE transaction_id=tx.id AND (split_id IS NULL OR (p_patch ? 'category_id' AND p_patch->>'category_id' IS NULL))) every));
    END IF;
    result:=public.save_transaction_command(p_budget_id,tx.id,tx.revision,row_patch,false,null);
    IF result->>'status'<>'saved' THEN RAISE EXCEPTION 'Records changed during correction.' USING ERRCODE='40001'; END IF;
    -- A tag is on the whole transaction or on some of its parts, not both.
    IF cardinality(added)>0 THEN
      DELETE FROM public.transaction_tags WHERE transaction_id=tx.id AND split_id IS NOT NULL AND tag_id=ANY(added);
    END IF;
    affected:=array_append(affected,tx.id);
  END LOOP;
  SELECT coalesce(array_agg(DISTINCT s.category_id),'{}') INTO categories
    FROM public.transaction_splits s JOIN public.transactions t ON t.id=s.transaction_id
    WHERE t.id=ANY(affected) AND NOT t.is_historical;
  result:=jsonb_build_object('status','saved','updated',cardinality(affected),'transactionIds',affected,'categoryIds',categories,
    'records',(SELECT jsonb_agg(jsonb_build_object('id',t.id,'revision',t.revision) ORDER BY t.id) FROM public.transactions t WHERE t.id=ANY(affected)));
  INSERT INTO public.budget_operations(account_id,operation_id,user_id,command,result) VALUES(p_budget_id,p_operation_id,auth.uid(),command,result);
  RETURN result;
END $$;

-- Settles entries that may be one transaction. p_decision has:
--   action    'keep' when they're all separate, or 'merge'
--   entries   each one with its id and the revision that was reviewed
--   keep      for a merge, the one that stays
--   separate  for a merge, entries that stay as they are
--   details   for a merge, what the one that stays says: description, date, is_historical,
--             splits, and the entries whose merchant and account it takes
-- The others are removed, and their money goes back to their envelopes once.
CREATE OR REPLACE FUNCTION public.resolve_duplicate_group(p_budget_id bigint,p_operation_id uuid,p_decision jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  cmd jsonb; receipt public.budget_operations; outcome jsonb; details jsonb; parts jsonb;
  ids bigint[]; keep bigint; copies bigint[]; separate bigint[]; merged bigint[]; every_tag bigint[];
  item public.transactions; first_one public.transactions; merchant public.transactions; place public.transactions; survivor public.transactions;
  found_count integer:=0; earliest date; latest date;
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  IF p_operation_id IS NULL OR jsonb_typeof(p_decision) IS DISTINCT FROM 'object' OR coalesce(p_decision->>'action','') NOT IN ('keep','merge')
    OR jsonb_typeof(p_decision->'entries') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid review decision.' USING ERRCODE='22023'; END IF;
  cmd:=jsonb_build_object('kind','duplicate_group','decision',p_decision);
  SELECT * INTO receipt FROM public.budget_operations WHERE account_id=p_budget_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF receipt.user_id IS DISTINCT FROM auth.uid() OR receipt.command IS DISTINCT FROM cmd THEN
      RAISE EXCEPTION 'Operation ID already used.' USING ERRCODE='22023'; END IF;
    RETURN receipt.result;
  END IF;
  ids:=ARRAY(SELECT DISTINCT (value->>'id')::bigint FROM jsonb_array_elements(p_decision->'entries') ORDER BY 1);
  IF cardinality(ids) NOT BETWEEN 2 AND 20 OR cardinality(ids)<>jsonb_array_length(p_decision->'entries') THEN
    RAISE EXCEPTION 'Choose between 2 and 20 different entries.' USING ERRCODE='22023'; END IF;

  FOR item IN SELECT * FROM public.transactions WHERE budget_account_id=p_budget_id AND id=ANY(ids) ORDER BY id FOR UPDATE LOOP
    IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_decision->'entries') e WHERE (e->>'id')::bigint=item.id AND (e->>'revision')::uuid=item.revision) THEN
      RETURN jsonb_build_object('status','conflict'); END IF;
    IF found_count=0 THEN first_one:=item; END IF;
    found_count:=found_count+1;
    IF item.transaction_type IS DISTINCT FROM first_one.transaction_type OR item.total_amount IS DISTINCT FROM first_one.total_amount THEN
      RAISE EXCEPTION 'These entries do not match.' USING ERRCODE='22023'; END IF;
    earliest:=least(earliest,item.date::date); latest:=greatest(latest,item.date::date);
  END LOOP;
  IF found_count<>cardinality(ids) OR EXISTS(SELECT 1 FROM public.duplicate_group_reviews r WHERE r.budget_account_id=p_budget_id AND r.transaction_ids && ids
    AND (SELECT count(DISTINCT i) FROM unnest(r.transaction_ids) i WHERE i=ANY(ids))>1) THEN
    RETURN jsonb_build_object('status','conflict'); END IF;
  IF latest-earliest>5 THEN RAISE EXCEPTION 'These entries do not match.' USING ERRCODE='22023'; END IF;

  IF p_decision->>'action'='keep' THEN
    INSERT INTO public.duplicate_group_reviews(budget_account_id,transaction_ids,group_fingerprint,reviewed_by)
      VALUES(p_budget_id,ids,array_to_string(ids,','),auth.uid());
    outcome:=jsonb_build_object('status','saved','removed',0);
  ELSE
    details:=p_decision->'details'; keep:=(p_decision->>'keep')::bigint;
    separate:=ARRAY(SELECT DISTINCT value::bigint FROM jsonb_array_elements_text(coalesce(p_decision->'separate','[]')) ORDER BY 1);
    merged:=ARRAY(SELECT i FROM unnest(ids) i WHERE i<>ALL(separate) ORDER BY i);
    copies:=ARRAY(SELECT i FROM unnest(merged) i WHERE i<>keep ORDER BY i);
    IF keep IS NULL OR keep<>ALL(merged) OR cardinality(copies)=0 OR NOT separate <@ ids
      OR jsonb_typeof(details) IS DISTINCT FROM 'object' OR NOT (details ?& ARRAY['description','date','is_historical','splits','merchantEntry','accountEntry'])
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(details) k WHERE k<>ALL(ARRAY['description','date','is_historical','splits','merchantEntry','accountEntry']))
      OR coalesce((details->>'merchantEntry')::bigint,0)<>ALL(merged) OR coalesce((details->>'accountEntry')::bigint,0)<>ALL(merged)
      OR to_char((details->>'date')::date,'YYYY-MM-DD') IS DISTINCT FROM details->>'date' THEN
      RAISE EXCEPTION 'Invalid merge details.' USING ERRCODE='22023'; END IF;
    SELECT * INTO STRICT merchant FROM public.transactions WHERE id=(details->>'merchantEntry')::bigint;
    SELECT * INTO STRICT place FROM public.transactions WHERE id=(details->>'accountEntry')::bigint;
    SELECT array_agg(DISTINCT tag_id) INTO every_tag FROM public.transaction_tags WHERE transaction_id=ANY(merged);
    parts:=public.splits_with_tags(keep,details->'splits');

    -- Undoing a history import removes what it added. This one isn't only from there anymore.
    IF EXISTS(SELECT 1 FROM unnest(merged) i WHERE NOT EXISTS(SELECT 1 FROM public.imported_transaction_links l JOIN public.imported_transactions s ON s.id=l.imported_transaction_id
        WHERE l.transaction_id=i AND s.source_identifier LIKE 'history:%'))
      OR (SELECT count(DISTINCT s.source_identifier) FROM public.imported_transaction_links l JOIN public.imported_transactions s ON s.id=l.imported_transaction_id WHERE l.transaction_id=ANY(merged))>1 THEN
      UPDATE public.imported_transactions s SET metadata=coalesce(s.metadata,'{}'::jsonb)||'{"created":false}' WHERE s.source_identifier LIKE 'history:%'
        AND EXISTS(SELECT 1 FROM public.imported_transaction_links l WHERE l.imported_transaction_id=s.id AND l.transaction_id=ANY(merged));
    END IF;
    -- The one that stays answers for every import, queued row and subscription payment, so a copy can't come back.
    WITH moved AS (DELETE FROM public.imported_transaction_links WHERE transaction_id=ANY(copies) RETURNING imported_transaction_id)
    INSERT INTO public.imported_transaction_links(imported_transaction_id,transaction_id)
      SELECT DISTINCT m.imported_transaction_id,keep FROM moved m
      WHERE NOT EXISTS(SELECT 1 FROM public.imported_transaction_links k WHERE k.transaction_id=keep AND k.imported_transaction_id=m.imported_transaction_id);
    UPDATE public.queued_imports SET imported_transaction_id=keep WHERE account_id=p_budget_id AND imported_transaction_id=ANY(copies);
    UPDATE public.recurring_transaction_matches m SET transaction_id=keep
      WHERE m.id IN (SELECT DISTINCT ON (x.recurring_transaction_id) x.id FROM public.recurring_transaction_matches x WHERE x.transaction_id=ANY(copies) ORDER BY x.recurring_transaction_id,x.id)
        AND NOT EXISTS(SELECT 1 FROM public.recurring_transaction_matches k WHERE k.transaction_id=keep AND k.recurring_transaction_id=m.recurring_transaction_id);
    UPDATE public.recurring_charge_transactions SET transaction_id=keep
      WHERE transaction_id=(SELECT min(x.transaction_id) FROM public.recurring_charge_transactions x WHERE x.transaction_id=ANY(copies))
        AND NOT EXISTS(SELECT 1 FROM public.recurring_charge_transactions k WHERE k.transaction_id=keep);
    -- A copy's earlier "these are separate" decisions are about the one that stays now.
    INSERT INTO public.duplicate_group_reviews(budget_account_id,transaction_ids,group_fingerprint,reviewed_by)
      SELECT p_budget_id,r.now_ids,array_to_string(r.now_ids,','),auth.uid()
      FROM (SELECT DISTINCT ARRAY(SELECT DISTINCT CASE WHEN i=ANY(copies) THEN keep ELSE i END FROM unnest(transaction_ids) i ORDER BY 1) now_ids
        FROM public.duplicate_group_reviews WHERE budget_account_id=p_budget_id AND transaction_ids && copies) r
      WHERE cardinality(r.now_ids)>1 ON CONFLICT(budget_account_id,transaction_ids) DO NOTHING;

    FOR item IN SELECT * FROM public.transactions WHERE id=ANY(copies) AND budget_account_id=p_budget_id ORDER BY id LOOP
      IF public.save_transaction_command(p_budget_id,item.id,item.revision,'{}',true,null)->>'status' IS DISTINCT FROM 'saved' THEN
        RAISE EXCEPTION 'Entries changed during the merge.' USING ERRCODE='40001'; END IF;
    END LOOP;
    SELECT * INTO STRICT survivor FROM public.transactions WHERE id=keep AND budget_account_id=p_budget_id;
    IF public.save_transaction_command(p_budget_id,keep,survivor.revision,(details-'merchantEntry'-'accountEntry')||jsonb_build_object(
        'splits',parts,'total_amount',survivor.total_amount,'merchant_group_id',merchant.merchant_group_id,'merchant_override_id',merchant.merchant_override_id,
        'account_id',place.account_id,'credit_card_id',place.credit_card_id,
        'tag_ids',(SELECT coalesce(jsonb_agg(i),'[]') FROM unnest(every_tag) i WHERE NOT jsonb_path_exists(parts,'$[*].tag_ids[*] ? (@ == $tag)',jsonb_build_object('tag',i)))
      ),false,null)->>'status' IS DISTINCT FROM 'saved' THEN
      RAISE EXCEPTION 'Entries changed during the merge.' USING ERRCODE='40001'; END IF;
    IF cardinality(separate)>0 THEN
      ids:=ARRAY(SELECT i FROM unnest(separate||keep) i ORDER BY i);
      INSERT INTO public.duplicate_group_reviews(budget_account_id,transaction_ids,group_fingerprint,reviewed_by)
        VALUES(p_budget_id,ids,array_to_string(ids,','),auth.uid()) ON CONFLICT(budget_account_id,transaction_ids) DO NOTHING;
    END IF;
    outcome:=jsonb_build_object('status','saved','kept',keep,'removed',cardinality(copies));
  END IF;
  INSERT INTO public.budget_operations(account_id,operation_id,user_id,command,result) VALUES(p_budget_id,p_operation_id,auth.uid(),cmd,outcome);
  RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.resolve_duplicate_group(bigint,uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.resolve_duplicate_group(bigint,uuid,jsonb) TO authenticated;
COMMIT;
