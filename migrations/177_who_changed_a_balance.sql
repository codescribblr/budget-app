-- =====================================================
-- Migration 177: Who changed a balance
-- =====================================================
-- Description: The history tables save a bank's automatic update the same way
--              as a person typing a balance, and only the description told them
--              apart. This gives every change a "made_by":
--                person  someone using the app
--                bank    an automatic bank connection
--                agent   an AI agent or another app, through our API
--                app     Jarback itself, such as a property value update
--              Older rows stay empty unless we know for sure.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A signed-in person's request carries their id. Our own server's doesn't.
CREATE OR REPLACE FUNCTION public.change_made_by()
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN auth.uid() IS NULL THEN 'app' ELSE 'person' END
$$;
REVOKE ALL ON FUNCTION public.change_made_by() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_made_by() TO authenticated, service_role;

DO $tables$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['category_balance_audit', 'account_balance_audit', 'credit_card_balance_audit',
    'loan_balance_audit', 'asset_value_audit'] LOOP
    -- The default comes second, so older rows stay empty instead of all saying "app".
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS made_by text CHECK (made_by IN (''person'', ''bank'', ''agent'', ''app''))', target);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN made_by SET DEFAULT public.change_made_by()', target);
  END LOOP;
END
$tables$;

-- Only these two jobs have ever written these descriptions.
UPDATE public.account_balance_audit SET made_by = 'bank' WHERE made_by IS NULL AND description = 'Plaid balance refresh';
UPDATE public.credit_card_balance_audit SET made_by = 'bank' WHERE made_by IS NULL AND description = 'Plaid balance refresh';
UPDATE public.asset_value_audit SET made_by = 'app' WHERE made_by IS NULL AND description = 'RentCast automated valuation';

-- The same bank refresh as migration 167. The only change is made_by on its two history rows.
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
       INSERT INTO credit_card_balance_audit(credit_card_id,budget_account_id,user_id,old_available_credit,new_available_credit,change_amount,change_type,description,metadata,made_by)
       VALUES(target,i.account_id,owner,old_available,new_available,new_available-old_available,'manual_edit','Plaid balance refresh',jsonb_build_object('old_outstanding',previous,'new_outstanding',bal),'bank');
     END IF;
   ELSIF bal IS NOT NULL AND NOT card THEN
     UPDATE accounts SET balance=bal,updated_at=now() WHERE id=target AND account_id=i.account_id AND updated_at<=p_observed AND balance IS DISTINCT FROM bal;
     IF FOUND THEN
       INSERT INTO account_balance_audit(account_id,budget_account_id,user_id,old_balance,new_balance,change_amount,change_type,description,made_by)
       VALUES(target,i.account_id,owner,previous,bal,bal-previous,'manual_edit','Plaid balance refresh','bank');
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

-- Who changed balances, and how often connected apps asked for something, for the
-- admin usage page. Counts only. The same people are left out as in usage_report.
CREATE OR REPLACE FUNCTION public.usage_who(p_days integer, p_zone text, p_without uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH period AS MATERIALIZED (
    SELECT ((now() AT TIME ZONE p_zone)::date - (p_days - 1))::timestamp AT TIME ZONE p_zone AS since
  ), changes AS (
    SELECT 'envelopes' AS kind, made_by, user_id, created_at FROM public.category_balance_audit
    UNION ALL SELECT 'accounts', made_by, user_id, created_at FROM public.account_balance_audit
    UNION ALL SELECT 'accounts', made_by, user_id, created_at FROM public.credit_card_balance_audit
    UNION ALL SELECT 'loans_and_assets', made_by, user_id, created_at FROM public.loan_balance_audit
    UNION ALL SELECT 'loans_and_assets', made_by, user_id, created_at FROM public.asset_value_audit
  ), counted AS (
    SELECT kind, made_by, user_id, count(*) AS times FROM changes
    WHERE created_at >= (SELECT since FROM period) GROUP BY 1, 2, 3
  )
  SELECT jsonb_build_object(
    'changes', (SELECT coalesce(jsonb_agg(c ORDER BY c.kind, c.times DESC, c.who), '[]') FROM (
      SELECT kind, coalesce(made_by, 'unknown') AS who, sum(times) AS times FROM counted
      WHERE user_id IS DISTINCT FROM p_without AND public.usage_is_on(user_id)
      GROUP BY 1, 2) c),
    -- This log is only kept for 90 days.
    'requests', (SELECT jsonb_build_object('agents', count(*) FILTER (WHERE k.agent_client_id IS NOT NULL),
        'apps', count(*) FILTER (WHERE k.agent_client_id IS NULL))
      FROM public.api_key_usage_log l JOIN public.api_keys k ON k.id = l.api_key_id
      WHERE l.created_at >= (SELECT since FROM period)
        AND k.created_by IS DISTINCT FROM p_without AND public.usage_is_on(k.created_by))
  )
$$;
REVOKE ALL ON FUNCTION public.usage_who(integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_who(integer, text, uuid) TO service_role;

COMMIT;
