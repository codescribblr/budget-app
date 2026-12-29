-- =====================================================
-- Migration: 190_premium_per_person.sql
-- Description: Premium belongs to the person who pays and covers every budget
--              they own. It used to belong to one budget. Nothing is canceled or
--              deleted. account_id stays, so the release before this one keeps
--              working while the new one starts.
-- =====================================================
BEGIN;

-- The budget somebody subscribed from says nothing about what is covered, and
-- deleting that budget must not end what they pay for.
ALTER TABLE public.user_subscriptions ALTER COLUMN account_id DROP NOT NULL;
ALTER TABLE public.user_subscriptions DROP CONSTRAINT IF EXISTS user_subscriptions_account_id_fkey;
ALTER TABLE public.user_subscriptions ADD CONSTRAINT user_subscriptions_account_id_fkey
  FOREIGN KEY (account_id) REFERENCES public.budget_accounts(id) ON DELETE SET NULL;

-- Each owner keeps the subscription that gives them the most. Any other one they have is
-- set aside with no user_id. This lists anybody who pays twice, to sort out in Stripe:
--   SELECT id, account_id, status, stripe_subscription_id FROM user_subscriptions WHERE user_id IS NULL AND stripe_subscription_id IS NOT NULL;
UPDATE public.user_subscriptions s SET user_id = CASE WHEN ranked.place = 1 THEN ranked.owner_id END
FROM (
  SELECT u.id, b.owner_id, row_number() OVER (
    PARTITION BY b.owner_id
    ORDER BY (u.tier = 'premium' AND u.status IN ('active','trialing')) DESC, (u.stripe_subscription_id IS NOT NULL) DESC, u.updated_at DESC, u.id DESC
  ) AS place
  FROM public.user_subscriptions u JOIN public.budget_accounts b ON b.id = u.account_id
) ranked
WHERE ranked.id = s.id AND s.user_id IS DISTINCT FROM CASE WHEN ranked.place = 1 THEN ranked.owner_id END;

ALTER TABLE public.user_subscriptions ADD CONSTRAINT user_subscriptions_user_id_key UNIQUE (user_id);

-- The one answer to "which subscription covers this budget?": its owner's. A deleted budget has none.
CREATE FUNCTION public.budget_subscription(p_budget bigint) RETURNS SETOF public.user_subscriptions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.* FROM public.budget_accounts b JOIN public.user_subscriptions s ON s.user_id = b.owner_id
  WHERE b.id = p_budget AND b.deleted_at IS NULL
$$;
REVOKE ALL ON FUNCTION public.budget_subscription(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.budget_subscription(bigint) TO service_role;

CREATE FUNCTION public.budget_has_premium(p_budget bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.budget_subscription(p_budget) s WHERE s.tier = 'premium' AND s.status IN ('active','trialing'))
$$;
REVOKE ALL ON FUNCTION public.budget_has_premium(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.budget_has_premium(bigint) TO service_role;

-- A change to somebody's plan refreshes every budget they own.
CREATE FUNCTION public.track_owner_subscription() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.mark_budget_resource(b.id, 'settings') FROM public.budget_accounts b
  WHERE b.deleted_at IS NULL AND b.owner_id IN (OLD.user_id, NEW.user_id);
  RETURN null;
END $$;
REVOKE ALL ON FUNCTION public.track_owner_subscription() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS subscription_resource ON public.user_subscriptions;
CREATE TRIGGER subscription_resource AFTER INSERT OR UPDATE OR DELETE ON public.user_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.track_owner_subscription();

-- Only the server saves a plan. These let an owner mark their own budget as Premium.
DROP POLICY IF EXISTS "Account owners can insert subscriptions" ON public.user_subscriptions;
DROP POLICY IF EXISTS "Account owners can update subscriptions" ON public.user_subscriptions;

-- As in migration 140, asking budget_has_premium.
CREATE OR REPLACE FUNCTION public.save_guarded_feature(p_budget_id bigint,p_name text,p_enabled boolean,p_revision uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_row public.user_feature_flags; saved public.user_feature_flags; dep text; buffer_id bigint;
BEGIN
 PERFORM public.lock_budget_write(p_budget_id);
 IF p_enabled IS NULL OR p_name <> ALL(ARRAY['tags','non_cash_assets','category_types','priority_system','smart_allocation','income_buffer','goals','loans','advanced_reporting','ai_chat','ai_onboarding','automatic_imports','retirement_planning','recurring_transactions']) THEN RAISE EXCEPTION 'Invalid feature.' USING ERRCODE='22023'; END IF;
 SELECT * INTO old_row FROM public.user_feature_flags WHERE account_id=p_budget_id AND feature_name=p_name FOR UPDATE;
 IF old_row.revision IS DISTINCT FROM p_revision THEN RETURN jsonb_build_object('status','conflict'); END IF;
 IF p_enabled AND p_name <> ALL(ARRAY['tags','non_cash_assets','ai_onboarding']) AND NOT public.budget_has_premium(p_budget_id) THEN RAISE EXCEPTION 'Premium subscription required.' USING ERRCODE='42501'; END IF;
 dep:=CASE p_name WHEN 'priority_system' THEN 'category_types' WHEN 'smart_allocation' THEN 'priority_system' WHEN 'income_buffer' THEN 'smart_allocation' WHEN 'advanced_reporting' THEN 'category_types' END;
 IF p_enabled AND dep IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.user_feature_flags WHERE account_id=p_budget_id AND feature_name=dep AND enabled) THEN RAISE EXCEPTION 'Enable the required feature first.' USING ERRCODE='22023'; END IF;
 IF NOT p_enabled AND p_name='category_types' AND EXISTS(SELECT 1 FROM public.categories WHERE account_id=p_budget_id AND category_type<>'monthly_expense') THEN RAISE EXCEPTION 'Change your non-monthly envelopes before disabling category types.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.user_feature_flags(account_id,feature_name,enabled,enabled_at,disabled_at,updated_at)
 VALUES(p_budget_id,p_name,p_enabled,CASE WHEN p_enabled THEN now() END,CASE WHEN NOT p_enabled THEN now() END,now())
 ON CONFLICT(account_id,feature_name) DO UPDATE SET enabled=excluded.enabled,enabled_at=excluded.enabled_at,disabled_at=excluded.disabled_at,updated_at=now() RETURNING * INTO saved;
 IF p_name='income_buffer' THEN
  IF p_enabled THEN
   SELECT id INTO buffer_id FROM public.categories WHERE account_id=p_budget_id AND (is_buffer OR name='Income Buffer') ORDER BY is_buffer DESC,id LIMIT 1 FOR UPDATE;
   IF buffer_id IS NULL THEN
    INSERT INTO public.categories(account_id,user_id,name,monthly_amount,current_balance,sort_order,is_system,is_buffer,category_type,priority)
    VALUES(p_budget_id,auth.uid(),'Income Buffer',0,0,-1,true,true,'target_balance',10);
   ELSE UPDATE public.categories SET is_system=true,is_buffer=true,is_archived=false WHERE id=buffer_id; END IF;
  ELSE UPDATE public.categories SET is_system=false,is_buffer=false,notes='Former Income Buffer category. You can delete this or repurpose it.' WHERE account_id=p_budget_id AND is_buffer; END IF;
 END IF;
 RETURN jsonb_build_object('status','saved','record',to_jsonb(saved));
END $$;

-- As in migration 177, asking budget_has_premium.
CREATE OR REPLACE FUNCTION public.apply_plaid_sync(p_id uuid,p_revision uuid,p_updates jsonb,p_mappings jsonb,p_observed timestamptz,p_status text,p_code text,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE i plaid_items; owner uuid; setup bigint; entry jsonb; m jsonb; target bigint; card boolean; bal numeric;
  previous numeric; old_available numeric; new_available numeric; lim numeric; signal_id uuid;
BEGIN
 SELECT * INTO i FROM plaid_items WHERE id=p_id AND revision=p_revision AND lifecycle='active' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.budget_accounts WHERE id=i.account_id FOR NO KEY UPDATE;
 SELECT b.owner_id INTO STRICT owner FROM budget_accounts b JOIN plaid_pilots p ON p.account_id=b.id AND p.owner_id=b.owner_id
 WHERE b.id=i.account_id AND public.budget_has_premium(b.id);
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

COMMIT;
