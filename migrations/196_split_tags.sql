-- =====================================================
-- Migration 196: Tags on one part of a split transaction
-- =====================================================
-- Description: A tag could only go on a whole transaction. When a $100 purchase
--              was split $60 and $40 between two projects, tagging it with both
--              made each project's report show $100.
--
--              A tag can now go on one part instead. transaction_tags.split_id
--              says which part. Without one, the tag is on the whole transaction,
--              as every tag is today, so nothing already saved changes.
--
--              A transaction with one part never has a tag on the part. It goes
--              on the whole transaction, which is the same amount.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Lets a tag prove that its part belongs to its transaction.
CREATE UNIQUE INDEX IF NOT EXISTS transaction_splits_id_transaction ON public.transaction_splits(id, transaction_id);

ALTER TABLE public.transaction_tags ADD COLUMN IF NOT EXISTS split_id bigint;
ALTER TABLE public.transaction_tags DROP CONSTRAINT IF EXISTS transaction_tags_split_fkey;
ALTER TABLE public.transaction_tags ADD CONSTRAINT transaction_tags_split_fkey
  FOREIGN KEY (split_id, transaction_id) REFERENCES public.transaction_splits(id, transaction_id) ON DELETE CASCADE;
COMMENT ON COLUMN public.transaction_tags.split_id IS 'The part of the transaction this tag is on. Empty means the whole transaction.';
CREATE INDEX IF NOT EXISTS idx_transaction_tags_split_id ON public.transaction_tags(split_id) WHERE split_id IS NOT NULL;

-- The same tag can be on two parts, but only once on each, and once on the whole.
-- Migration 197 drops the old rule, which the release before this one still uses.
CREATE UNIQUE INDEX IF NOT EXISTS transaction_tags_once ON public.transaction_tags(transaction_id, tag_id, split_id) NULLS NOT DISTINCT;

-- Fills in the tags of each new part that doesn't name its own, so a change to the
-- envelopes from somewhere that doesn't know about them, such as our API, an AI app
-- or an older open page, doesn't lose them. A part keeps its tags when it is still
-- its envelope's only part, or when its envelope and amount are the same. After that,
-- a part with the same amount as one that is gone was moved to another envelope.
CREATE OR REPLACE FUNCTION public.splits_with_tags(p_transaction bigint, p_splits jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH had AS (
    SELECT s.id, s.category_id, s.amount, count(*) OVER (PARTITION BY s.category_id) AS parts,
      row_number() OVER (PARTITION BY s.category_id, s.amount ORDER BY s.id) AS nth
    FROM public.transaction_splits s WHERE s.transaction_id = p_transaction
  ), wanted AS (
    SELECT e.value, e.ordinality AS place, v.category_id, v.amount, count(*) OVER (PARTITION BY v.category_id) AS parts,
      row_number() OVER (PARTITION BY v.category_id, v.amount ORDER BY e.ordinality) AS nth
    FROM jsonb_array_elements(p_splits) WITH ORDINALITY e
    CROSS JOIN LATERAL (SELECT (e.value->>'category_id')::bigint AS category_id, (e.value->>'amount')::numeric AS amount) v
  ), kept AS (
    SELECT w.place, h.id FROM wanted w JOIN had h ON h.category_id = w.category_id
      AND ((h.parts = 1 AND w.parts = 1) OR (h.amount = w.amount AND h.nth = w.nth))
  ), moved AS (
    SELECT w.place, h.id
    FROM (SELECT place, amount, row_number() OVER (PARTITION BY amount ORDER BY place) AS nth FROM wanted WHERE place NOT IN (SELECT k.place FROM kept k)) w
    JOIN (SELECT id, amount, row_number() OVER (PARTITION BY amount ORDER BY id) AS nth FROM had WHERE id NOT IN (SELECT k.id FROM kept k)) h USING (amount, nth)
  )
  SELECT coalesce(jsonb_agg(w.value || jsonb_build_object('tag_ids', coalesce(w.value->'tag_ids', (
    SELECT jsonb_agg(t.tag_id) FROM (SELECT * FROM kept UNION ALL SELECT * FROM moved) was
    JOIN public.transaction_tags t ON t.split_id = was.id WHERE was.place = w.place
  ), '[]')) ORDER BY w.place), '[]')
  FROM wanted w
$$;
REVOKE ALL ON FUNCTION public.splits_with_tags(bigint, jsonb) FROM PUBLIC, anon, authenticated;

-- Same as migration 135, except that each entry in p_patch.splits can have tag_ids,
-- and p_patch.tag_ids only replaces the tags on the whole transaction.
CREATE OR REPLACE FUNCTION public.save_transaction_command_without_category_evidence(p_budget_id bigint,p_id bigint,p_revision uuid,p_patch jsonb,p_delete boolean DEFAULT false,p_operation_id uuid DEFAULT null)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_tx public.transactions; new_tx public.transactions; old_splits jsonb:='[]'; new_splits jsonb; entry jsonb;
  c public.categories; delta numeric; total numeric; saved jsonb; receipt public.budget_operations; command jsonb;
  parts jsonb; part_id bigint; left_over jsonb:='[]';
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  command:=jsonb_build_object('kind','transaction','id',p_id,'revision',p_revision,'patch',CASE WHEN p_id IS NULL THEN p_patch-'merchant_group_id' ELSE p_patch END,'delete',p_delete);
  IF p_operation_id IS NOT NULL THEN
    SELECT * INTO receipt FROM public.budget_operations WHERE account_id=p_budget_id AND operation_id=p_operation_id;
    IF FOUND THEN
      IF receipt.user_id<>auth.uid() OR receipt.command<>command THEN RAISE EXCEPTION 'Operation ID already used.' USING ERRCODE='22023'; END IF;
      RETURN jsonb_build_object('status','saved','record',receipt.result);
    END IF;
  END IF;
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k<>ALL(ARRAY['date','description','transaction_type','is_historical','merchant_group_id','merchant_override_id','account_id','credit_card_id','tag_ids','splits','total_amount'])) THEN
    RAISE EXCEPTION 'Invalid transaction details.' USING ERRCODE='22023'; END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO old_tx FROM public.transactions WHERE id=p_id AND budget_account_id=p_budget_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
    IF p_revision IS NULL OR old_tx.revision<>p_revision THEN
      RETURN jsonb_build_object('status','conflict','latest',to_jsonb(old_tx)||jsonb_build_object('splits',(SELECT coalesce(jsonb_agg(s),'[]') FROM public.transaction_splits s WHERE transaction_id=p_id),'tag_ids',(SELECT coalesce(jsonb_agg(tag_id),'[]') FROM public.transaction_tags WHERE transaction_id=p_id AND split_id IS NULL)));
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('category_id',category_id,'amount',amount)),'[]') INTO old_splits FROM public.transaction_splits WHERE transaction_id=p_id;
    new_tx:=old_tx;
  ELSE
    IF p_delete OR p_operation_id IS NULL THEN RAISE EXCEPTION 'Invalid new transaction.' USING ERRCODE='22023'; END IF;
    new_tx.transaction_type:='expense';new_tx.is_historical:=false;
  END IF;
  IF p_delete THEN new_splits:='[]';
  ELSE
    new_tx:=jsonb_populate_record(new_tx,p_patch-'tag_ids'-'splits');
    new_splits:=coalesce(p_patch->'splits',old_splits);
    IF new_tx.description IS NULL OR length(btrim(new_tx.description)) NOT BETWEEN 1 AND 10000 OR new_tx.date IS NULL OR new_tx.transaction_type NOT IN ('income','expense') OR new_tx.is_historical IS NULL THEN
      RAISE EXCEPTION 'Enter a date, description and transaction type.' USING ERRCODE='22023'; END IF;
    IF new_tx.account_id IS NOT NULL AND new_tx.credit_card_id IS NOT NULL THEN RAISE EXCEPTION 'Choose one account or card.' USING ERRCODE='22023'; END IF;
    IF (new_tx.account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.accounts WHERE id=new_tx.account_id AND account_id=p_budget_id))
      OR (new_tx.credit_card_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.credit_cards WHERE id=new_tx.credit_card_id AND account_id=p_budget_id))
      OR (new_tx.merchant_group_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.merchant_groups WHERE id=new_tx.merchant_group_id AND account_id=p_budget_id)) THEN
      RAISE EXCEPTION 'Choose accounts and merchants in this budget.' USING ERRCODE='22023'; END IF;
    IF jsonb_typeof(new_splits)<>'array' OR jsonb_array_length(new_splits)>1000 THEN RAISE EXCEPTION 'Invalid splits.' USING ERRCODE='22023'; END IF;
    total:=0;
    FOR entry IN SELECT value FROM jsonb_array_elements(new_splits) LOOP
      IF NOT EXISTS (SELECT 1 FROM public.categories WHERE id=(entry->>'category_id')::bigint AND account_id=p_budget_id)
        OR jsonb_typeof(entry->'amount') IS DISTINCT FROM 'number' OR (entry->>'amount')::numeric<=0 OR (entry->>'amount')::numeric>99999999.99 OR (entry->>'amount')::numeric<>round((entry->>'amount')::numeric,2) THEN
        RAISE EXCEPTION 'Choose an envelope in this budget and a positive amount for every split.' USING ERRCODE='22023'; END IF;
      total:=total+(entry->>'amount')::numeric;
    END LOOP;
    IF jsonb_array_length(new_splits)>0 THEN
      IF p_patch ? 'total_amount' AND (p_patch->>'total_amount')::numeric<>total THEN RAISE EXCEPTION 'Splits must add up to the total.' USING ERRCODE='22023'; END IF;
      new_tx.total_amount:=total;
    END IF;
    IF new_tx.total_amount IS NULL OR new_tx.total_amount<=0 OR new_tx.total_amount>99999999.99 THEN RAISE EXCEPTION 'Enter a positive total.' USING ERRCODE='22023'; END IF;
    IF p_patch ? 'tag_ids' AND (jsonb_typeof(p_patch->'tag_ids')<>'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_patch->'tag_ids') t WHERE NOT EXISTS (SELECT 1 FROM public.tags WHERE id=t::bigint AND account_id=p_budget_id))) THEN
      RAISE EXCEPTION 'Choose tags in this budget.' USING ERRCODE='22023'; END IF;
    -- Each part with its tags. The balance history below only needs the envelopes and amounts.
    IF p_patch ? 'splits' THEN
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(new_splits) s WHERE s ? 'tag_ids' AND jsonb_typeof(s->'tag_ids')<>'array') THEN
        RAISE EXCEPTION 'Choose tags in this budget.' USING ERRCODE='22023'; END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(new_splits) s CROSS JOIN LATERAL jsonb_array_elements_text(s->'tag_ids') t
        WHERE NOT EXISTS (SELECT 1 FROM public.tags WHERE id=t::bigint AND account_id=p_budget_id)) THEN
        RAISE EXCEPTION 'Choose tags in this budget.' USING ERRCODE='22023'; END IF;
      parts:=public.splits_with_tags(p_id,new_splits);
      -- Whoever sent parts without any word about tags didn't mean to remove one. When its part is gone, it goes on the whole transaction.
      IF NOT p_patch ? 'tag_ids' AND NOT jsonb_path_exists(new_splits,'$[*].tag_ids') THEN
        SELECT coalesce(jsonb_agg(DISTINCT t.tag_id),'[]') INTO left_over FROM public.transaction_tags t
        WHERE t.transaction_id=p_id AND t.split_id IS NOT NULL AND NOT jsonb_path_exists(parts,'$[*].tag_ids[*] ? (@ == $tag)',jsonb_build_object('tag',t.tag_id));
      END IF;
      SELECT coalesce(jsonb_agg(value-'tag_ids' ORDER BY ordinality),'[]') INTO new_splits FROM jsonb_array_elements(parts) WITH ORDINALITY;
    END IF;
    IF p_id IS NULL THEN
      INSERT INTO public.transactions(user_id,budget_account_id,date,description,transaction_type,is_historical,total_amount,account_id,credit_card_id,merchant_group_id,merchant_override_id)
      VALUES(auth.uid(),p_budget_id,new_tx.date,new_tx.description,new_tx.transaction_type,new_tx.is_historical,new_tx.total_amount,new_tx.account_id,new_tx.credit_card_id,new_tx.merchant_group_id,new_tx.merchant_override_id) RETURNING * INTO new_tx;
      p_id:=new_tx.id;
    ELSE
      UPDATE public.transactions SET date=new_tx.date,description=new_tx.description,transaction_type=new_tx.transaction_type,is_historical=new_tx.is_historical,total_amount=new_tx.total_amount,
        account_id=new_tx.account_id,credit_card_id=new_tx.credit_card_id,merchant_group_id=new_tx.merchant_group_id,merchant_override_id=new_tx.merchant_override_id,updated_at=now() WHERE id=p_id RETURNING * INTO new_tx;
    END IF;
  END IF;
  -- Apply each category's net difference once. Historical records have no effect.
  FOR c IN SELECT * FROM public.categories WHERE account_id=p_budget_id AND NOT is_system AND id IN (
    SELECT (value->>'category_id')::bigint FROM jsonb_array_elements(old_splits||new_splits)) ORDER BY id FOR UPDATE LOOP
    SELECT coalesce(sum((value->>'amount')::numeric),0) INTO delta FROM jsonb_array_elements(old_splits) WHERE (value->>'category_id')::bigint=c.id;
    delta:=CASE WHEN old_tx.id IS NULL OR old_tx.is_historical THEN 0 WHEN old_tx.transaction_type='income' THEN -delta ELSE delta END;
    SELECT coalesce(sum((value->>'amount')::numeric),0) INTO total FROM jsonb_array_elements(new_splits) WHERE (value->>'category_id')::bigint=c.id;
    delta:=delta+CASE WHEN p_delete OR new_tx.is_historical THEN 0 WHEN new_tx.transaction_type='income' THEN total ELSE -total END;
    IF delta<>0 THEN
      UPDATE public.categories SET current_balance=current_balance+delta,updated_at=now() WHERE id=c.id;
      INSERT INTO public.category_balance_audit(category_id,account_id,user_id,old_balance,new_balance,change_amount,change_type,transaction_id,description,metadata)
      VALUES(c.id,p_budget_id,auth.uid(),c.current_balance,c.current_balance+delta,delta,CASE WHEN p_delete THEN 'transaction_delete' WHEN old_tx.id IS NULL THEN 'transaction_create' ELSE 'transaction_update' END,p_id,coalesce(new_tx.description,old_tx.description),
        jsonb_build_object('transaction_date',coalesce(new_tx.date,old_tx.date),'previous_splits',old_splits,'new_splits',new_splits,'operation_id',p_operation_id));
    END IF;
  END LOOP;
  IF p_delete THEN
    DELETE FROM public.transactions WHERE id=p_id AND budget_account_id=p_budget_id;
    saved:=jsonb_build_object('success',true);
  ELSE
    IF p_patch ? 'splits' OR old_tx.id IS NULL THEN
      DELETE FROM public.transaction_splits WHERE transaction_id=p_id;
      FOR entry IN SELECT value FROM jsonb_array_elements(parts) WITH ORDINALITY ORDER BY ordinality LOOP
        INSERT INTO public.transaction_splits(transaction_id,category_id,amount)
          VALUES(p_id,(entry->>'category_id')::bigint,(entry->>'amount')::numeric) RETURNING id INTO part_id;
        INSERT INTO public.transaction_tags(transaction_id,split_id,tag_id)
          SELECT DISTINCT p_id,part_id,t::bigint FROM jsonb_array_elements_text(entry->'tag_ids') t WHERE jsonb_array_length(parts)>1;
      END LOOP;
    END IF;
    -- Rules only fill in tags when nobody chose any, here or on a part.
    IF old_tx.id IS NULL AND coalesce(p_patch->'tag_ids','[]')='[]'::jsonb AND NOT jsonb_path_exists(coalesce(parts,'[]'),'$[*].tag_ids[*]') THEN
      SELECT jsonb_set(p_patch,'{tag_ids}',coalesce(jsonb_agg(DISTINCT r.tag_id),'[]')) INTO p_patch
      FROM public.tag_rules r JOIN public.tags tag ON tag.id=r.tag_id AND tag.account_id=p_budget_id
      WHERE r.account_id=p_budget_id AND r.is_active AND CASE r.rule_type
        WHEN 'description' THEN position(lower(r.rule_value) in lower(new_tx.description))>0
        WHEN 'merchant' THEN position(lower(r.rule_value) in lower(coalesce((SELECT display_name FROM public.merchant_groups WHERE id=new_tx.merchant_group_id),new_tx.description)))>0
        WHEN 'category' THEN EXISTS(SELECT 1 FROM public.transaction_splits s JOIN public.categories cat ON cat.id=s.category_id WHERE s.transaction_id=p_id AND (cat.id::text=r.rule_value OR position(lower(r.rule_value) in lower(cat.name))>0))
        WHEN 'amount' THEN CASE WHEN r.rule_value ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN abs(new_tx.total_amount-r.rule_value::numeric)<0.01 ELSE false END
        ELSE false END;
    END IF;
    IF p_patch ? 'tag_ids' THEN
      DELETE FROM public.transaction_tags WHERE transaction_id=p_id AND split_id IS NULL;
      INSERT INTO public.transaction_tags(transaction_id,tag_id) SELECT DISTINCT p_id,value::bigint FROM jsonb_array_elements_text(p_patch->'tag_ids');
    END IF;
    -- One part is the whole transaction, so its tags belong there.
    IF jsonb_array_length(parts)=1 THEN left_over:=left_over||(parts->0->'tag_ids'); END IF;
    INSERT INTO public.transaction_tags(transaction_id,tag_id) SELECT DISTINCT p_id,t::bigint FROM jsonb_array_elements_text(left_over) t
      ON CONFLICT(transaction_id,tag_id,split_id) DO NOTHING;
    SELECT to_jsonb(t)||jsonb_build_object('splits',(SELECT coalesce(jsonb_agg(to_jsonb(s)||jsonb_build_object('category_name',cat.name,
        'tags',(SELECT coalesce(jsonb_agg(tags),'[]') FROM public.transaction_tags tt JOIN public.tags ON tags.id=tt.tag_id WHERE tt.split_id=s.id)) ORDER BY s.id),'[]') FROM public.transaction_splits s JOIN public.categories cat ON cat.id=s.category_id WHERE s.transaction_id=p_id),
      'tags',(SELECT coalesce(jsonb_agg(tags),'[]') FROM public.transaction_tags tt JOIN public.tags ON tags.id=tt.tag_id WHERE tt.transaction_id=p_id AND tt.split_id IS NULL)) INTO saved FROM public.transactions t WHERE id=p_id;
  END IF;
  IF p_operation_id IS NOT NULL THEN INSERT INTO public.budget_operations(account_id,operation_id,user_id,command,result) VALUES(p_budget_id,p_operation_id,auth.uid(),command,saved); END IF;
  RETURN jsonb_build_object('status','saved','record',saved);
END $$;

-- Same as migration 163, except that it knows which part a tag is on.
CREATE OR REPLACE FUNCTION public.resolve_duplicate_pair(p_budget_id bigint, p_operation_id uuid, p_action text,
  p_keep bigint, p_keep_revision uuid, p_other bigint, p_other_revision uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  keep_tx public.transactions;
  other_tx public.transactions;
  prior public.budget_operations;
  command jsonb;
  outcome jsonb;
  pair bigint[] := ARRAY[least(p_keep,p_other),greatest(p_keep,p_other)];
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  IF p_keep=p_other OR p_operation_id IS NULL OR p_action IS NULL OR p_action NOT IN ('both','remove') THEN
    RAISE EXCEPTION 'Invalid review decision.' USING ERRCODE='22023';
  END IF;
  command := jsonb_build_object('kind','duplicate_review','action',p_action,'keep',p_keep,
    'other',p_other,'keepRevision',p_keep_revision,'otherRevision',p_other_revision);
  SELECT * INTO prior FROM public.budget_operations WHERE account_id=p_budget_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.user_id<>auth.uid() OR prior.command<>command THEN
      RAISE EXCEPTION 'Operation ID already used.' USING ERRCODE='22023';
    END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO keep_tx FROM public.transactions WHERE budget_account_id=p_budget_id AND id=p_keep FOR UPDATE;
  SELECT * INTO other_tx FROM public.transactions WHERE budget_account_id=p_budget_id AND id=p_other FOR UPDATE;
  IF keep_tx.id IS NULL OR other_tx.id IS NULL OR keep_tx.revision IS DISTINCT FROM p_keep_revision
    OR other_tx.revision IS DISTINCT FROM p_other_revision OR EXISTS (
      SELECT 1 FROM public.duplicate_group_reviews WHERE budget_account_id=p_budget_id AND transaction_ids @> pair
    ) THEN RETURN jsonb_build_object('status','conflict'); END IF;
  IF num_nonnulls(keep_tx.account_id,keep_tx.credit_card_id)<>1
    OR keep_tx.account_id IS DISTINCT FROM other_tx.account_id OR keep_tx.credit_card_id IS DISTINCT FROM other_tx.credit_card_id
    OR keep_tx.transaction_type IS DISTINCT FROM other_tx.transaction_type OR keep_tx.total_amount IS DISTINCT FROM other_tx.total_amount
    OR abs(keep_tx.date::date-other_tx.date::date)>5 THEN
    RAISE EXCEPTION 'These entries do not match.' USING ERRCODE='22023';
  END IF;
  IF p_action='both' THEN
    INSERT INTO public.duplicate_group_reviews(budget_account_id,transaction_ids,group_fingerprint,reviewed_by)
    VALUES(p_budget_id,pair,array_to_string(pair,','),auth.uid());
  ELSE
    -- Preserve future import deduplication, queue history and recurring matches.
    UPDATE public.imported_transaction_links l SET transaction_id=p_keep
      WHERE l.transaction_id=p_other AND NOT EXISTS (SELECT 1 FROM public.imported_transaction_links k
        WHERE k.transaction_id=p_keep AND k.imported_transaction_id=l.imported_transaction_id);
    UPDATE public.queued_imports SET imported_transaction_id=p_keep
      WHERE account_id=p_budget_id AND imported_transaction_id=p_other;
    UPDATE public.recurring_transaction_matches m SET transaction_id=p_keep
      WHERE m.transaction_id=p_other AND NOT EXISTS (SELECT 1 FROM public.recurring_transaction_matches k
        WHERE k.transaction_id=p_keep AND k.recurring_transaction_id=m.recurring_transaction_id);
    -- A part's tags move to the same part of the entry that stays: same envelope, same amount.
    -- The other tags go on the whole of it. A tag it already has stays where it is.
    INSERT INTO public.transaction_tags(transaction_id,split_id,tag_id)
      SELECT p_keep,kept.id,t.tag_id
      FROM (SELECT id,category_id,amount,row_number() OVER (PARTITION BY category_id,amount ORDER BY id) nth FROM public.transaction_splits WHERE transaction_id=p_other) gone
      JOIN (SELECT id,category_id,amount,row_number() OVER (PARTITION BY category_id,amount ORDER BY id) nth FROM public.transaction_splits WHERE transaction_id=p_keep) kept USING (category_id,amount,nth)
      JOIN public.transaction_tags t ON t.split_id=gone.id
      WHERE NOT EXISTS (SELECT 1 FROM public.transaction_tags k WHERE k.transaction_id=p_keep AND k.tag_id=t.tag_id);
    INSERT INTO public.transaction_tags(transaction_id,tag_id)
      SELECT DISTINCT p_keep,t.tag_id FROM public.transaction_tags t WHERE t.transaction_id=p_other
        AND NOT EXISTS (SELECT 1 FROM public.transaction_tags k WHERE k.transaction_id=p_keep AND k.tag_id=t.tag_id);
    outcome := public.save_transaction_command(p_budget_id,p_other,p_other_revision,'{}',true,null);
    IF outcome->>'status' IS DISTINCT FROM 'saved' THEN
      RAISE EXCEPTION 'Entries changed during review.' USING ERRCODE='40001';
    END IF;
  END IF;
  outcome := jsonb_build_object('status','saved');
  INSERT INTO public.budget_operations(account_id,operation_id,user_id,command,result)
    VALUES(p_budget_id,p_operation_id,auth.uid(),command,outcome);
  RETURN outcome;
END $$;

-- Same as migration 185, except that it also keeps the tags chosen for each part.
CREATE OR REPLACE FUNCTION public.import_transactions(p_budget bigint, p_source_type text, p_file_name text, p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  maker uuid;
  item jsonb;
  patch jsonb;
  record_id bigint;
  started public.transactions;
  saved_id bigint;
  operation uuid;
  imported integer := 0;
  skipped bigint[] := '{}';
  place bigint;
BEGIN
  -- An API key works as the person who made it. See save_transaction_for_key.
  IF public.agent_action_id() IS NOT NULL THEN
    SELECT approved_by INTO maker FROM public.agent_actions
    WHERE id = public.agent_action_id() AND budget_account_id = p_budget AND status = 'started';
    IF maker IS NULL THEN
      RAISE EXCEPTION 'This change could not be recorded, so it was not made.' USING ERRCODE = '42501';
    END IF;
    PERFORM set_config('request.jwt.claim.sub', maker::text, true),
      set_config('request.jwt.claims', jsonb_build_object('sub', maker, 'role', 'authenticated')::text, true);
  END IF;
  -- Another import waits here, so it sees these rows as already imported and these balances.
  PERFORM public.lock_budget_write(p_budget);

  -- Oldest first, so the balance history reads in order.
  FOR item, place IN SELECT e.value, e.ordinality FROM jsonb_array_elements(p_rows) WITH ORDINALITY e ORDER BY e.value->'patch'->>'date', e.ordinality LOOP
    IF coalesce(item->>'hash', '') = '' THEN
      RAISE EXCEPTION 'A transaction is missing its import reference.' USING ERRCODE = '22023';
    END IF;
    -- A tag can be deleted after the review. The transaction is still wanted.
    patch := item->'patch' || jsonb_build_object(
      'tag_ids', (SELECT coalesce(jsonb_agg(t.id), '[]') FROM public.tags t WHERE t.account_id = p_budget AND item->'patch'->'tag_ids' @> to_jsonb(t.id)),
      'splits', (SELECT coalesce(jsonb_agg(s.value || jsonb_build_object('tag_ids', (SELECT coalesce(jsonb_agg(t.id), '[]') FROM public.tags t
        WHERE t.account_id = p_budget AND s.value->'tag_ids' @> to_jsonb(t.id))) ORDER BY s.ordinality), '[]') FROM jsonb_array_elements(item->'patch'->'splits') WITH ORDINALITY s));
    started := NULL;

    SELECT i.id INTO record_id FROM public.imported_transactions i WHERE i.account_id = p_budget AND i.hash = item->>'hash';
    IF NOT FOUND THEN
      INSERT INTO public.imported_transactions(user_id, account_id, import_date, source_type, source_identifier, transaction_date, merchant, description, amount, hash, metadata)
      VALUES (auth.uid(), p_budget, now(), p_source_type, p_file_name, patch->>'date', item->>'merchant', patch->>'description', (item->>'amount')::numeric, item->>'hash', item->'metadata')
      RETURNING id INTO record_id;
    ELSIF EXISTS (SELECT 1 FROM public.imported_transaction_links l WHERE l.imported_transaction_id = record_id) THEN
      skipped := skipped || place;
      CONTINUE;
    ELSE
      -- Imports used to be able to stop halfway. Finish that transaction instead of adding it twice.
      SELECT t.* INTO started FROM public.transactions t
      WHERE t.budget_account_id = p_budget AND t.date = patch->>'date' AND t.description = patch->>'description'
        AND t.total_amount = round(abs((item->>'amount')::numeric), 2)
        AND NOT EXISTS (SELECT 1 FROM public.imported_transaction_links l WHERE l.transaction_id = t.id)
      ORDER BY t.id LIMIT 1 FOR UPDATE;
    END IF;

    IF EXISTS (SELECT 1 FROM public.transaction_splits s WHERE s.transaction_id = started.id) THEN
      -- It has its envelopes, so its money may have moved already. Only fill in what comes after that.
      saved_id := started.id;
      UPDATE public.transactions SET merchant_group_id = (patch->>'merchant_group_id')::bigint WHERE id = saved_id AND merchant_group_id IS NULL;
      INSERT INTO public.transaction_tags(transaction_id, tag_id)
      SELECT saved_id, t::bigint FROM jsonb_array_elements_text(patch->'tag_ids') t ON CONFLICT DO NOTHING;
    ELSE
      operation := gen_random_uuid();
      saved_id := public.save_transaction_command_without_category_evidence(p_budget, started.id, started.revision, patch, false, operation)->'record'->>'id';
      UPDATE public.category_balance_audit SET change_type = 'transaction_import', metadata = metadata || jsonb_build_object('import_file_name', p_file_name)
      WHERE transaction_id = saved_id AND metadata->>'operation_id' = operation::text;
      -- That command adds tags by rule when none were chosen. An import keeps to the ones from the review.
      IF patch->'tag_ids' = '[]' AND NOT jsonb_path_exists(patch, '$.splits[*].tag_ids[*]') THEN DELETE FROM public.transaction_tags WHERE transaction_id = saved_id; END IF;
    END IF;
    INSERT INTO public.imported_transaction_links(imported_transaction_id, transaction_id) VALUES (record_id, saved_id);
    imported := imported + 1;
  END LOOP;
  -- The report lists them in the order they were sent.
  RETURN jsonb_build_object('imported', imported, 'skippedItems', (
    SELECT coalesce(jsonb_agg(jsonb_build_object('description', e.value->'patch'->>'description', 'reason', 'Already imported') ORDER BY e.ordinality), '[]')
    FROM jsonb_array_elements(p_rows) WITH ORDINALITY e WHERE e.ordinality = ANY(skipped)));
END $$;

-- Same as migration 164, except that a tag on one of the merged parts isn't also on the whole.
CREATE OR REPLACE FUNCTION public.merge_duplicate_pair(p_budget_id bigint,p_operation_id uuid,p_keep bigint,p_keep_revision uuid,
 p_other bigint,p_other_revision uuid,p_details jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  cmd jsonb; receipt public.budget_operations; result jsonb; patch jsonb; every_tag bigint[]; parts jsonb;
  merchant public.transactions; survivor public.transactions;
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  cmd:=jsonb_build_object('kind','custom_duplicate_merge','keep',p_keep,'other',p_other,
    'keepRevision',p_keep_revision,'otherRevision',p_other_revision,'details',p_details);
  SELECT * INTO receipt FROM public.budget_operations WHERE account_id=p_budget_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF receipt.command IS DISTINCT FROM cmd OR receipt.user_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Operation ID already used.' USING ERRCODE='22023'; END IF;
    RETURN receipt.result;
  END IF;
  IF jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR NOT (p_details ?& ARRAY['description','date','merchantEntry','splits','is_historical'])
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_details) k WHERE k<>ALL(ARRAY['description','date','merchantEntry','splits','is_historical']))
    OR (p_details->>'merchantEntry')::bigint NOT IN (p_keep,p_other) OR p_details->>'merchantEntry' IS NULL
    OR to_char((p_details->>'date')::date,'YYYY-MM-DD') IS DISTINCT FROM p_details->>'date' THEN
    RAISE EXCEPTION 'Invalid merge details.' USING ERRCODE='22023'; END IF;
  SELECT * INTO merchant FROM public.transactions WHERE budget_account_id=p_budget_id AND id=(p_details->>'merchantEntry')::bigint FOR UPDATE;
  SELECT array_agg(DISTINCT tag_id) INTO every_tag FROM public.transaction_tags WHERE transaction_id IN (p_keep,p_other);
  result:=public.resolve_duplicate_pair(p_budget_id,p_operation_id,'remove',p_keep,p_keep_revision,p_other,p_other_revision);
  IF result->>'status'<>'saved' THEN RETURN result; END IF;
  SELECT * INTO STRICT survivor FROM public.transactions WHERE id=p_keep AND budget_account_id=p_budget_id FOR UPDATE;
  parts:=public.splits_with_tags(p_keep,p_details->'splits');
  patch:=(p_details-'merchantEntry')||jsonb_build_object('merchant_group_id',merchant.merchant_group_id,
    'merchant_override_id',merchant.merchant_override_id,'total_amount',survivor.total_amount,
    'tag_ids',(SELECT coalesce(jsonb_agg(i),'[]') FROM unnest(every_tag) i WHERE NOT jsonb_path_exists(parts,'$[*].tag_ids[*] ? (@ == $tag)',jsonb_build_object('tag',i))));
  result:=public.save_transaction_command(p_budget_id,p_keep,survivor.revision,patch,false,null);
  IF result->>'status'<>'saved' THEN RAISE EXCEPTION 'Changed during merge.' USING ERRCODE='40001'; END IF;
  result:=jsonb_build_object('status','saved');
  UPDATE public.budget_operations SET command=cmd
    WHERE account_id=p_budget_id AND operation_id=p_operation_id;
  RETURN result;
END $$;

-- Same as migration 165, except that a tag on one of the merged parts isn't also on the whole.
CREATE OR REPLACE FUNCTION public.resolve_queued_duplicate(p_budget_id bigint,p_batch text,p_operation_id uuid,p_action text,
  p_queue bigint,p_queue_revision uuid,p_posted bigint,p_posted_revision uuid,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 q public.queued_imports; t public.transactions; receipt public.budget_operations; cmd jsonb;
 result jsonb; imported_id bigint; existing_tags jsonb; parts jsonb;
BEGIN
 PERFORM public.lock_budget_write(p_budget_id);
 IF p_operation_id IS NULL OR p_action IS NULL OR p_action NOT IN ('skip','merge','separate') THEN
   RAISE EXCEPTION 'Invalid duplicate decision.' USING ERRCODE='22023';
 END IF;
 cmd:=jsonb_build_object('kind','queued_duplicate','action',p_action,'batch',p_batch,'queue',p_queue,'posted',p_posted,
   'queueRevision',p_queue_revision,'postedRevision',p_posted_revision,'patch',p_patch);
 SELECT * INTO receipt FROM public.budget_operations WHERE account_id=p_budget_id AND operation_id=p_operation_id;
 IF FOUND THEN
   IF receipt.command IS DISTINCT FROM cmd OR receipt.user_id IS DISTINCT FROM auth.uid() THEN
     RAISE EXCEPTION 'Operation ID already used.' USING ERRCODE='22023'; END IF;
   RETURN receipt.result;
 END IF;
 SELECT * INTO q FROM public.queued_imports WHERE id=p_queue AND account_id=p_budget_id AND source_batch_id=p_batch FOR UPDATE;
 SELECT * INTO t FROM public.transactions WHERE id=p_posted AND budget_account_id=p_budget_id FOR UPDATE;
 IF t.id IS NULL OR q.id IS NULL OR q.status NOT IN ('pending','reviewing','approved') OR q.revision IS DISTINCT FROM p_queue_revision
    OR t.revision IS DISTINCT FROM p_posted_revision OR p_posted=ANY(q.duplicate_review_exclusions)
    OR num_nonnulls(t.account_id,t.credit_card_id)<>1 OR t.account_id IS DISTINCT FROM q.target_account_id
    OR t.credit_card_id IS DISTINCT FROM q.target_credit_card_id OR t.transaction_type IS DISTINCT FROM q.transaction_type
    OR t.total_amount IS DISTINCT FROM q.amount OR abs(t.date::date-q.transaction_date::date)>5 THEN
   RETURN jsonb_build_object('status','conflict');
 END IF;
 IF p_action='separate' THEN
   UPDATE public.queued_imports SET duplicate_review_exclusions=array_append(duplicate_review_exclusions,p_posted) WHERE id=q.id;
 ELSE
   -- Remember this source identity for future imports without posting another financial transaction.
   INSERT INTO public.imported_transactions(user_id,account_id,import_date,source_type,source_identifier,transaction_date,merchant,description,amount,hash,metadata)
     VALUES(auth.uid(),p_budget_id,now()::text,'CSV Import','Automatic Import - Batch '||p_batch,q.transaction_date,coalesce(q.merchant,q.description),q.description,q.amount,q.hash,
     jsonb_build_object('originalRow',q.original_data,'duplicateDecision',p_action))
     ON CONFLICT(account_id,hash) DO NOTHING RETURNING id INTO imported_id;
   IF imported_id IS NULL THEN
     SELECT id INTO STRICT imported_id FROM public.imported_transactions WHERE account_id=p_budget_id AND hash=q.hash;
     IF NOT EXISTS(SELECT 1 FROM public.imported_transaction_links WHERE imported_transaction_id=imported_id AND transaction_id=t.id)
       OR EXISTS(SELECT 1 FROM public.imported_transaction_links WHERE imported_transaction_id=imported_id AND transaction_id<>t.id) THEN
       RETURN jsonb_build_object('status','conflict'); END IF;
   ELSE
     INSERT INTO public.imported_transaction_links(imported_transaction_id,transaction_id) VALUES(imported_id,t.id);
   END IF;
   IF p_action='merge' THEN
     IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR NOT (p_patch ?& ARRAY['description','date','splits','is_historical'])
       OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k<>ALL(ARRAY['description','date','splits','is_historical']))
       OR to_char((p_patch->>'date')::date,'YYYY-MM-DD') IS DISTINCT FROM p_patch->>'date' THEN
       RAISE EXCEPTION 'Invalid merged details.' USING ERRCODE='22023'; END IF;
     parts:=public.splits_with_tags(t.id,p_patch->'splits');
     SELECT coalesce(jsonb_agg(DISTINCT tag_id),'[]') INTO existing_tags FROM (
       SELECT tag_id FROM public.transaction_tags WHERE transaction_id=t.id UNION ALL SELECT unnest(q.tag_ids)
     ) all_tags WHERE NOT jsonb_path_exists(parts,'$[*].tag_ids[*] ? (@ == $tag)',jsonb_build_object('tag',tag_id));
     result:=public.save_transaction_command(p_budget_id,t.id,t.revision,p_patch||jsonb_build_object('total_amount',t.total_amount,'tag_ids',existing_tags),false,null);
     IF result->>'status' IS DISTINCT FROM 'saved' THEN RAISE EXCEPTION 'Transaction changed during review.' USING ERRCODE='40001'; END IF;
   END IF;
   UPDATE public.queued_imports SET status=CASE WHEN p_action='skip' THEN 'rejected' ELSE 'imported' END,
     imported_transaction_id=t.id,imported_at=CASE WHEN p_action='merge' THEN now() ELSE NULL END,
     reviewed_at=now(),reviewed_by=auth.uid(),updated_at=now(),
     review_notes=concat_ws(E'\n',nullif(q.review_notes,''),CASE WHEN p_action='skip' THEN 'Skipped as duplicate of saved transaction ' ELSE 'Merged into saved transaction ' END||t.id::text) WHERE id=q.id;
 END IF;
 result:=jsonb_build_object('status','saved','action',p_action);
 INSERT INTO public.budget_operations(account_id,operation_id,user_id,command,result) VALUES(p_budget_id,p_operation_id,auth.uid(),cmd,result);
 RETURN result;
END $$;

COMMIT;
