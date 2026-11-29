-- Preserve a trial slot's history even after the bank authorization is revoked.
BEGIN;
ALTER TABLE public.plaid_items ADD COLUMN lifecycle text NOT NULL DEFAULT 'active'
  CHECK(lifecycle IN ('active','paused','disconnecting','disconnected'));
ALTER TABLE public.plaid_items DROP CONSTRAINT plaid_one_institution;
CREATE UNIQUE INDEX plaid_current_institution ON public.plaid_items(account_id,institution_id) WHERE lifecycle <> 'disconnected';

CREATE FUNCTION public.plaid_transaction_fields(raw jsonb, mapping jsonb)
RETURNS TABLE(day text,description text,direction text) LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
  SELECT coalesce(CASE WHEN mapping->>'dateField'='authorized' THEN raw->>'authorized_date' END,raw->>'posted_date'),
         coalesce(CASE WHEN mapping->>'descriptionField'='merchant' THEN nullif(raw->>'merchant_name','') END,raw->>'bank_description'),
         CASE WHEN ((raw->>'signed_amount')::numeric < 0) <> coalesce((mapping->>'reverseAmounts')::boolean,false) THEN 'income' ELSE 'expense' END;
$$;
REVOKE ALL ON FUNCTION public.plaid_transaction_fields(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.plaid_transaction_fields(jsonb,jsonb) TO service_role;

-- Earlier rows have the bank's posted date and the normalized direction but no source account key.
UPDATE public.queued_imports q SET original_data=q.original_data || jsonb_build_object(
 'plaid_source',md5(m->>'remote'),'bank_description',q.description,'merchant_name',q.merchant,
 'signed_amount',CASE WHEN q.transaction_type='income' THEN -q.amount ELSE q.amount END)
FROM public.plaid_items i CROSS JOIN LATERAL jsonb_array_elements(i.mappings) m
JOIN public.automatic_import_setups s ON s.source_type='plaid'
WHERE s.account_id=i.account_id AND s.source_identifier=i.id::text AND q.import_setup_id=s.id AND q.account_id=i.account_id
 AND q.original_data->>'provider'='plaid' AND q.status IN ('reviewing','pending')
 AND q.source_batch_id LIKE ('plaid-'||i.id||'-'||(m->>'target')||'-'||(m->>'kind')||'-%');

CREATE OR REPLACE FUNCTION public.apply_plaid_sync(p_id uuid,p_revision uuid,p_updates jsonb,p_mappings jsonb,p_observed timestamptz,p_status text,p_code text,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE i plaid_items; owner uuid; setup bigint; entry jsonb; m jsonb; target bigint; card boolean; bal numeric;
  previous numeric; old_available numeric; new_available numeric; lim numeric; signal_id uuid;
BEGIN
 SELECT * INTO i FROM plaid_items WHERE id=p_id AND revision=p_revision AND lifecycle='active' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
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
     'plaid-'||i.id||'-'||target||'-'||(m->>'kind')||'-'||(p_observed AT TIME ZONE 'UTC')::date,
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
 RETURN true;
END $$;

CREATE FUNCTION public.edit_plaid_item(p_budget bigint,p_id uuid,p_revision uuid,p_lifecycle text,p_mappings jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE i plaid_items; m jsonb; prior jsonb; setup_id bigint;
BEGIN
 SELECT * INTO i FROM plaid_items WHERE id=p_id AND account_id=p_budget AND revision=p_revision FOR UPDATE;
 IF NOT FOUND OR i.lifecycle='disconnected' THEN RETURN false; END IF;
 IF NOT ((i.lifecycle IN ('active','paused') AND p_lifecycle IN ('active','paused','disconnecting')) OR
         (i.lifecycle='disconnecting' AND p_lifecycle='disconnected')) THEN RETURN false; END IF;
 SELECT id INTO setup_id FROM automatic_import_setups WHERE account_id=p_budget AND source_type='plaid' AND source_identifier=p_id::text;
 IF p_mappings IS NOT NULL THEN
  IF i.lifecycle NOT IN ('active','paused') OR p_lifecycle<>i.lifecycle THEN RETURN false; END IF;
  FOR m IN SELECT value FROM jsonb_array_elements(p_mappings) LOOP
   SELECT value INTO prior FROM jsonb_array_elements(i.mappings) WHERE value->>'remote'=m->>'remote';
   IF prior IS NULL OR (prior - 'cursor')=(m - 'cursor') OR m->>'target' IS NULL THEN CONTINUE; END IF;
   IF m->>'kind'='credit_card' THEN
    PERFORM id FROM credit_cards WHERE account_id=p_budget AND id=(m->>'target')::bigint;
   ELSE
    PERFORM id FROM accounts WHERE account_id=p_budget AND id=(m->>'target')::bigint AND account_type=m->>'kind';
   END IF;
   IF NOT FOUND THEN RAISE EXCEPTION 'Invalid account match'; END IF;
   UPDATE queued_imports q SET target_account_id=CASE WHEN m->>'kind'<>'credit_card' THEN (m->>'target')::bigint END,
    target_credit_card_id=CASE WHEN m->>'kind'='credit_card' THEN (m->>'target')::bigint END,
    transaction_date=(SELECT day FROM plaid_transaction_fields(q.original_data,m)),
    description=(SELECT description FROM plaid_transaction_fields(q.original_data,m)),
    transaction_type=(SELECT direction FROM plaid_transaction_fields(q.original_data,m)),
    processing_tasks=coalesce(q.processing_tasks,'{}'::jsonb) || '{"csv_mapping":true,"duplicate_detection":false,"categorization":false,"ai_categorization":false,"import_defaults_assignment":false}'::jsonb,
    updated_at=now()
   WHERE q.account_id=p_budget AND q.import_setup_id=setup_id AND q.status IN ('pending','reviewing')
    AND q.original_data->>'plaid_source'=md5(m->>'remote');
  END LOOP;
 END IF;
 IF p_lifecycle IN ('paused','disconnecting') AND i.incident IS NOT NULL THEN
  UPDATE notifications SET sent_at=now() WHERE budget_account_id=p_budget AND notification_type_id='plaid_connection_attention'
   AND sent_at IS NULL AND metadata->>'incident'=i.incident::text;
 END IF;
 UPDATE plaid_items SET incident=CASE WHEN p_lifecycle IN ('paused','disconnecting') THEN NULL ELSE incident END,lifecycle=p_lifecycle,mappings=coalesce(p_mappings,mappings),revision=gen_random_uuid(),next_check=now(),
  access_secret=CASE WHEN p_lifecycle='disconnected' THEN '' ELSE access_secret END
 WHERE id=p_id;
 UPDATE automatic_import_setups SET is_active=p_lifecycle='active' WHERE account_id=p_budget AND id=setup_id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.edit_plaid_item(bigint,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.edit_plaid_item(bigint,uuid,uuid,text,jsonb) TO service_role;
COMMIT;
