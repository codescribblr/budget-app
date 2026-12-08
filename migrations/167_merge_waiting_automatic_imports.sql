BEGIN;

-- Keep the original fetch identity when a row moves to an older review batch.
ALTER TABLE public.queued_imports ADD COLUMN automatic_import_origin_batch text;
-- Keep duplicate protection on the original fetch. Two different feeds may
-- legitimately have queued the same hash for the user to compare.
ALTER TABLE public.queued_imports DROP CONSTRAINT queued_imports_account_id_hash_source_batch_id_key;
CREATE UNIQUE INDEX queued_imports_account_id_hash_source_batch_id_key ON public.queued_imports
  (account_id, hash, coalesce(automatic_import_origin_batch,source_batch_id));
CREATE INDEX imported_transactions_deleted_queue_batch ON public.imported_transactions
  (account_id, (metadata->>'batchId')) WHERE metadata @> '{"deletedFromQueue":true}';

CREATE FUNCTION public.is_automatic_import_row(source text, origin_batch text, raw jsonb, row_hash text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT coalesce(source IN ('plaid','email','yodlee','finicity','mx') OR (
    source = 'manual' AND origin_batch LIKE 'bank-activity-%'
    AND raw->>'bank_activity_source' <> '' AND raw->>'Bank reference' = row_hash
  ), false)
$$;

-- Both operations take the budget lock before inspecting the queue. A review
-- either opens the complete combined batch or closes the original to additions.
CREATE FUNCTION public.start_automatic_import_review(p_budget_id bigint, p_batch_id text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  UPDATE public.queued_imports q SET status = 'reviewing', reviewed_at = now(), reviewed_by = auth.uid()
  FROM public.automatic_import_setups s
  WHERE q.account_id = p_budget_id AND q.source_batch_id = p_batch_id AND q.status = 'pending'
    AND s.id = q.import_setup_id AND s.account_id = q.account_id
    AND public.is_automatic_import_row(s.source_type, coalesce(q.automatic_import_origin_batch,q.source_batch_id), q.original_data, q.hash);
END $$;

CREATE FUNCTION public.merge_waiting_automatic_imports(p_budget_id bigint)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  destination record;
  keeper text;
  tasks jsonb;
  combined_csv jsonb;
  merged integer := 0;
BEGIN
  IF current_user IN ('service_role','postgres','supabase_admin') THEN
    PERFORM 1 FROM public.budget_accounts WHERE id = p_budget_id FOR NO KEY UPDATE;
  ELSE
    PERFORM public.lock_budget_write(p_budget_id);
  END IF;

  FOR destination IN
    WITH open_ids AS (
      SELECT DISTINCT q.source_batch_id
      FROM public.queued_imports q JOIN public.automatic_import_setups s ON s.id = q.import_setup_id
      WHERE q.account_id = p_budget_id AND q.status = 'pending' AND q.source_batch_id IS NOT NULL
        AND public.is_automatic_import_row(s.source_type,coalesce(q.automatic_import_origin_batch,q.source_batch_id),q.original_data,q.hash)
    ), locked_rows AS MATERIALIZED (
      -- Include closed siblings. One reviewed row disqualifies the entire batch.
      SELECT q.id, q.source_batch_id, q.automatic_import_origin_batch, q.original_data, q.hash, q.status,
        q.reviewed_at, q.reviewed_by, q.review_notes, q.imported_at, q.imported_transaction_id,
        q.category_review, q.category_suggestion, q.duplicate_review_exclusions, q.suggested_category_id,
        q.processing_tasks, q.target_account_id, q.target_credit_card_id, q.csv_data IS NOT NULL AS has_file,
        s.source_type FROM open_ids b
      JOIN public.queued_imports q ON q.account_id = p_budget_id AND q.source_batch_id = b.source_batch_id
      LEFT JOIN public.automatic_import_setups s ON s.id = q.import_setup_id AND s.account_id = q.account_id
      ORDER BY q.id FOR UPDATE OF q
    ), eligible AS (
      SELECT source_batch_id, min(target_account_id) AS bank, min(target_credit_card_id) AS card
      FROM locked_rows
      GROUP BY source_batch_id
      HAVING bool_and(
        public.is_automatic_import_row(source_type,coalesce(automatic_import_origin_batch,source_batch_id),original_data,hash)
        AND status = 'pending' AND reviewed_at IS NULL AND reviewed_by IS NULL AND review_notes IS NULL
        AND imported_at IS NULL AND imported_transaction_id IS NULL
        AND category_review IS NULL AND category_suggestion IS NULL AND cardinality(duplicate_review_exclusions) = 0
        AND suggested_category_id IS NULL AND coalesce(original_data->>'isDuplicate','false') <> 'true'
        AND coalesce(original_data->>'duplicateType','') = ''
        -- Connected feeds acquire a CSV block when the user re-maps them.
        -- The bank-check helper supplies its CSV and account default on arrival.
        AND (source_type = 'manual' OR (NOT has_file AND NOT (
          coalesce(processing_tasks,'{}') @> '{"import_defaults_assignment":true}')))

        -- Mapping and default-account flags can already be set by the producer.
        AND (coalesce(processing_tasks,'{}') - ARRAY['csv_mapping','import_defaults_assignment',
            'duplicate_detection','categorization','ai_categorization']) = '{}'
        AND NOT (coalesce(processing_tasks,'{}') @> '{"duplicate_detection":true}'
              OR coalesce(processing_tasks,'{}') @> '{"categorization":true}'
              OR coalesce(processing_tasks,'{}') @> '{"ai_categorization":true}')
        AND num_nonnulls(target_account_id,target_credit_card_id) = 1
      ) AND count(DISTINCT (target_account_id,target_credit_card_id)) = 1
    )
    SELECT array_agg(q.id) AS members, min(q.id) AS header, count(DISTINCT e.source_batch_id) AS batches
    FROM eligible e JOIN locked_rows q USING (source_batch_id)
    WHERE NOT EXISTS (SELECT FROM public.imported_transactions t WHERE t.account_id = p_budget_id
      AND t.metadata->>'batchId' = e.source_batch_id AND t.metadata @> '{"deletedFromQueue":true}')
    GROUP BY e.bank,e.card HAVING count(DISTINCT e.source_batch_id) > 1
  LOOP
    -- Only move rows examined under lock, even if an older producer appends
    -- another attachment using the same source ID while this task runs.
    SELECT source_batch_id INTO keeper FROM public.queued_imports WHERE id = destination.header;

    -- A check still needed by any fetch is also needed by the combined batch.
    SELECT coalesce(q.processing_tasks,'{}') || coalesce((
      SELECT jsonb_object_agg(flag.key,false)
      FROM public.queued_imports member CROSS JOIN LATERAL jsonb_each(member.processing_tasks) flag
      WHERE member.account_id = p_budget_id AND member.id = ANY(destination.members)
        AND flag.value = 'false'::jsonb
    ),'{}') INTO tasks FROM public.queued_imports q WHERE q.id = destination.header;

    -- Bank downloads all use the same four-column export. Keep the full file
    -- available for re-mapping with exactly one header, even after several merges.
    combined_csv := NULL;
    IF NOT EXISTS (SELECT FROM public.queued_imports q JOIN public.automatic_import_setups s ON s.id=q.import_setup_id
      WHERE q.account_id=p_budget_id AND q.id = ANY(destination.members) AND s.source_type <> 'manual') THEN
      SELECT jsonb_build_array('["Date","Description","Signed amount","Bank reference"]'::jsonb)
        || jsonb_agg(line.value ORDER BY q.id,line.n) INTO combined_csv
      FROM public.queued_imports q CROSS JOIN LATERAL jsonb_array_elements(q.csv_data) WITH ORDINALITY line(value,n)
      WHERE q.account_id=p_budget_id AND q.id = ANY(destination.members) AND line.n>1;
    END IF;

    UPDATE public.queued_imports q SET
      automatic_import_origin_batch = coalesce(q.automatic_import_origin_batch,q.source_batch_id),
      source_batch_id = keeper,
      processing_tasks = CASE WHEN q.id = destination.header THEN tasks ELSE q.processing_tasks END,
      csv_file_name = CASE WHEN combined_csv IS NULL THEN q.csv_file_name WHEN q.id = destination.header THEN 'Bank activity.csv' END,
      csv_data = CASE WHEN combined_csv IS NULL THEN q.csv_data WHEN q.id = destination.header THEN combined_csv END
    WHERE q.account_id = p_budget_id AND q.id = ANY(destination.members)
      AND (q.source_batch_id <> keeper OR q.id = destination.header);
    merged := merged + destination.batches - 1;
  END LOOP;
  RETURN merged;
END $$;
REVOKE ALL ON FUNCTION public.start_automatic_import_review(bigint,text), public.merge_waiting_automatic_imports(bigint) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.start_automatic_import_review(bigint,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.merge_waiting_automatic_imports(bigint) TO authenticated,service_role;

-- Use a fresh identity per pull so later same-day activity cannot enter an open review.
CREATE OR REPLACE FUNCTION public.apply_plaid_sync(p_id uuid,p_revision uuid,p_updates jsonb,p_mappings jsonb,p_observed timestamptz,p_status text,p_code text,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE i plaid_items; owner uuid; setup bigint; entry jsonb; m jsonb; target bigint; card boolean; bal numeric;
  previous numeric; old_available numeric; new_available numeric; lim numeric; signal_id uuid;
BEGIN
 SELECT * INTO i FROM plaid_items WHERE id=p_id AND revision=p_revision AND lifecycle='active' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.budget_accounts WHERE id=i.account_id FOR NO KEY UPDATE;
 SELECT b.owner_id INTO STRICT owner FROM budget_accounts b JOIN plaid_pilots p ON p.account_id=b.id AND p.owner_id=b.owner_id
 JOIN user_subscriptions s ON s.account_id=b.id AND s.tier='premium' AND s.status IN ('active','trialing') WHERE b.id=i.account_id;
 INSERT INTO automatic_import_setups(account_id,user_id,source_type,source_identifier,integration_name,bank_name)
 VALUES(i.account_id,owner,'plaid',i.id::text,i.institution||' via Plaid',i.institution)
 ON CONFLICT(account_id,source_identifier) WHERE source_type='plaid' DO UPDATE SET bank_name=excluded.bank_name
 RETURNING id INTO setup;
 FOR entry IN SELECT value FROM jsonb_array_elements(p_updates) LOOP
   SELECT value INTO STRICT m FROM jsonb_array_elements(i.mappings) WHERE value->>'remote'=entry->>'remote';
   target:=(m->>'target')::bigint; card:=m->>'kind'='credit_card';
   IF target IS NULL THEN RAISE EXCEPTION 'Unmapped account'; END IF;
   IF card THEN
     SELECT current_balance,available_credit INTO STRICT previous,old_available FROM credit_cards WHERE id=target AND account_id=i.account_id FOR UPDATE;
   ELSE
     SELECT balance INTO STRICT previous FROM accounts WHERE id=target AND account_id=i.account_id AND account_type=m->>'kind' FOR UPDATE;
   END IF;
   DELETE FROM queued_imports q WHERE q.account_id=i.account_id AND q.import_setup_id=setup AND q.status IN ('pending','reviewing')
     AND q.hash IN (SELECT jsonb_array_elements_text(entry->'removed'));
   INSERT INTO queued_imports(account_id,import_setup_id,transaction_date,description,merchant,amount,transaction_type,hash,
     target_account_id,target_credit_card_id,status,source_batch_id,original_data)
   SELECT i.account_id,setup,f.day,f.description,t.merchant,abs(t.amount),f.direction,t.hash,
     CASE WHEN NOT card THEN target END,CASE WHEN card THEN target END,'pending',
     'plaid-'||i.id||'-'||target||'-'||(m->>'kind')||'-'||p_revision,
     src.raw
   FROM jsonb_to_recordset(entry->'posted') AS t(day text,description text,merchant text,amount numeric,hash text,authorized_day text)
   CROSS JOIN LATERAL (SELECT jsonb_build_object('provider','plaid','plaid_source',md5(m->>'remote'),'posted_date',t.day,'authorized_date',t.authorized_day,'bank_description',t.description,'merchant_name',t.merchant,'signed_amount',t.amount) AS raw) src
   CROSS JOIN LATERAL public.plaid_transaction_fields(src.raw,m) f
   ON CONFLICT(account_id,hash) WHERE hash LIKE 'plaid:%' DO UPDATE
     SET transaction_date=excluded.transaction_date, description=excluded.description, merchant=excluded.merchant,
         amount=excluded.amount,transaction_type=excluded.transaction_type,original_data=excluded.original_data,updated_at=now()
     WHERE queued_imports.import_setup_id=excluded.import_setup_id AND queued_imports.status IN ('pending','reviewing');
   bal:=(entry->>'current')::numeric;
   IF bal IS NOT NULL AND card THEN
     new_available:=coalesce((entry->>'available')::numeric,old_available);
     lim:=(entry->>'limit')::numeric;
     UPDATE credit_cards SET current_balance=bal,available_credit=new_available,credit_limit=coalesce(lim,credit_limit),updated_at=now()
       WHERE id=target AND account_id=i.account_id AND updated_at<=p_observed AND
         (current_balance,available_credit,credit_limit) IS DISTINCT FROM (bal,new_available,coalesce(lim,credit_limit));
     IF FOUND THEN
       INSERT INTO credit_card_balance_audit(credit_card_id,budget_account_id,user_id,old_available_credit,new_available_credit,change_amount,change_type,description,metadata)
       VALUES(target,i.account_id,owner,old_available,new_available,new_available-old_available,'manual_edit','Plaid balance refresh',jsonb_build_object('old_outstanding',previous,'new_outstanding',bal));
     END IF;
   ELSIF bal IS NOT NULL AND NOT card THEN
     UPDATE accounts SET balance=bal,updated_at=now() WHERE id=target AND account_id=i.account_id AND updated_at<=p_observed AND balance IS DISTINCT FROM bal;
     IF FOUND THEN
       INSERT INTO account_balance_audit(account_id,budget_account_id,user_id,old_balance,new_balance,change_amount,change_type,description)
       VALUES(target,i.account_id,owner,previous,bal,bal-previous,'manual_edit','Plaid balance refresh');
     END IF;
   END IF;
 END LOOP;
 IF p_status='reconnect' THEN
   signal_id:=coalesce(i.incident,gen_random_uuid());
   IF i.incident IS NULL THEN
     INSERT INTO notifications(user_id,budget_account_id,notification_type_id,title,message,action_url,action_label,scheduled_for,in_app_created,in_app_created_at,metadata)
     VALUES(owner,i.account_id,'plaid_connection_attention','Reconnect '||i.institution,
       'Your bank needs your attention to keep balances and transactions up to date.',p_url||'?connection='||i.id,'Reconnect bank',now(),true,now(),
       jsonb_build_object('incident',signal_id));
   END IF;
 ELSIF p_status='retry' THEN signal_id:=i.incident;
 END IF;
 UPDATE plaid_items SET mappings=p_mappings,revision=gen_random_uuid(),checked_at=now(),status=p_status,error_code=p_code,incident=signal_id,
   last_success=CASE WHEN jsonb_array_length(p_updates)>0 THEN now() ELSE last_success END,
   next_check=least(now()+CASE WHEN p_status='retry' THEN interval '30 minutes' ELSE interval '6 hours' END,
     ((now() AT TIME ZONE 'UTC')::date + 1)::timestamp AT TIME ZONE 'UTC') WHERE id=p_id;
 UPDATE automatic_import_setups SET is_active=p_status IN ('connected','retry'),last_fetch_at=now(),last_error=p_code,
    last_successful_fetch_at=CASE WHEN jsonb_array_length(p_updates)>0 THEN now() ELSE last_successful_fetch_at END WHERE id=setup;
 IF jsonb_array_length(p_updates)>0 THEN PERFORM public.merge_waiting_automatic_imports(i.account_id); END IF;
 RETURN true;
END $$;

COMMIT;
