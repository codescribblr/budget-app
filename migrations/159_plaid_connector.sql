BEGIN;

-- Only the application server can use Plaid credentials or change trial access.
CREATE TABLE public.plaid_pilots (
  account_id bigint PRIMARY KEY REFERENCES public.budget_accounts ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users,
  credentials text NOT NULL
);
CREATE TABLE public.plaid_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id bigint NOT NULL REFERENCES public.plaid_pilots ON DELETE CASCADE,
  item_id text NOT NULL UNIQUE, access_secret text NOT NULL,
  client_user_id text NOT NULL, institution text NOT NULL, institution_id text NOT NULL,
  mappings jsonb NOT NULL DEFAULT '[]',
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'mapping',
  error_code text, last_success timestamptz, checked_at timestamptz,
  last_webhook_at timestamptz, last_webhook_code text,
  incident uuid, next_check timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plaid_one_institution UNIQUE(account_id, institution_id)
);
CREATE INDEX plaid_items_due ON public.plaid_items(next_check);
CREATE TABLE public.plaid_link_sessions (
  account_id bigint PRIMARY KEY REFERENCES public.plaid_pilots ON DELETE CASCADE,
  id uuid NOT NULL UNIQUE, repair_id uuid REFERENCES public.plaid_items,
  token_secret text, hosted_url text, expires_at timestamptz NOT NULL,
  phase text NOT NULL CHECK (phase IN ('starting','open','exchanging','complete','ended','uncertain')),
  result_id uuid, message text
);
ALTER TABLE public.plaid_pilots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plaid_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plaid_link_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plaid_items, public.plaid_pilots, public.plaid_link_sessions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.plaid_items, public.plaid_pilots, public.plaid_link_sessions TO service_role;
CREATE UNIQUE INDEX plaid_setup_identifier ON public.automatic_import_setups(account_id,source_identifier) WHERE source_type='plaid';
CREATE UNIQUE INDEX plaid_queue_transaction ON public.queued_imports(account_id,hash) WHERE hash LIKE 'plaid:%';

-- Separate delivery progress lets the worker retry a failed channel without repeating a successful one.
ALTER TABLE public.notifications ADD COLUMN plaid_push_done boolean NOT NULL DEFAULT false;
ALTER TABLE public.notifications ADD COLUMN plaid_attempts integer NOT NULL DEFAULT 0;
CREATE INDEX plaid_alert_due ON public.notifications(scheduled_for)
 WHERE notification_type_id='plaid_connection_attention' AND sent_at IS NULL;
ALTER TABLE public.notification_delivery_log DROP CONSTRAINT IF EXISTS notification_delivery_log_channel_check;
ALTER TABLE public.notification_delivery_log ADD CONSTRAINT notification_delivery_log_channel_check CHECK(channel IN ('in_app','push','email'));

INSERT INTO public.notification_types(id,name,description,category,default_email_enabled,default_in_app_enabled,default_push_enabled,requires_account_context)
VALUES ('plaid_connection_attention','Bank connection needs attention','Reconnect a bank to resume automatic imports.','budget_alerts',true,true,true,true)
ON CONFLICT (id) DO NOTHING;

-- One commit covers the queue, balances and cursors. A mapping edit, reconnect or another
-- sync invalidates an in-flight result before it can update any financial records.
CREATE FUNCTION public.apply_plaid_sync(p_id uuid,p_revision uuid,p_updates jsonb,p_mappings jsonb,p_observed timestamptz,p_status text,p_code text,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE i plaid_items; owner uuid; setup bigint; entry jsonb; m jsonb; target bigint; card boolean; bal numeric;
  previous numeric; old_available numeric; new_available numeric; lim numeric; signal_id uuid;
BEGIN
 SELECT * INTO i FROM plaid_items WHERE id=p_id AND revision=p_revision FOR UPDATE;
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
   SELECT i.account_id,setup,t.day,t.description,t.merchant,abs(t.amount),CASE WHEN t.amount<0 THEN 'income' ELSE 'expense' END,t.hash,
     CASE WHEN NOT card THEN target END,CASE WHEN card THEN target END,'pending',
     'plaid-'||i.id||'-'||target||'-'||(m->>'kind')||'-'||(p_observed AT TIME ZONE 'UTC')::date,
     jsonb_build_object('provider','plaid','posted_date',t.day)
   FROM jsonb_to_recordset(entry->'posted') AS t(day text,description text,merchant text,amount numeric,hash text)
   ON CONFLICT(account_id,hash) WHERE hash LIKE 'plaid:%' DO UPDATE
     SET transaction_date=excluded.transaction_date, description=excluded.description, merchant=excluded.merchant,
         amount=excluded.amount,transaction_type=excluded.transaction_type,updated_at=now()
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
REVOKE ALL ON FUNCTION public.apply_plaid_sync(uuid,uuid,jsonb,jsonb,timestamptz,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_plaid_sync(uuid,uuid,jsonb,jsonb,timestamptz,text,text,text) TO service_role;
COMMIT;
