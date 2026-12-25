-- Guided budget setup: a resumable draft, one atomic create step, and first-month milestones.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.budget_setups (
  account_id bigint PRIMARY KEY REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- draft: answering questions; guided: building it by hand with the tour;
  -- skipped: chose an empty budget; complete: setup created this budget.
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','guided','skipped','complete')),
  step text,
  -- Cleared when setup completes. The budget itself is then the only copy of these figures.
  answers jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(answers) = 'object' AND pg_column_size(answers) < 65536),
  -- What setup created plus the next payday, for the tour and the first-month card.
  result jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(result) = 'object'),
  milestones jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(milestones) = 'object'),
  operation_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
ALTER TABLE public.budget_setups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.budget_setups FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.budget_setups TO authenticated;
GRANT ALL ON public.budget_setups TO service_role;
CREATE POLICY "Members can view budget setup" ON public.budget_setups
  FOR SELECT TO authenticated USING (public.user_has_account_access(account_id));
CREATE POLICY "Editors can start budget setup" ON public.budget_setups
  FOR INSERT TO authenticated WITH CHECK (public.user_has_account_write_access(account_id) AND user_id = auth.uid());
CREATE POLICY "Editors can update budget setup" ON public.budget_setups
  FOR UPDATE TO authenticated USING (public.user_has_account_write_access(account_id))
  WITH CHECK (public.user_has_account_write_access(account_id));

-- Creates every account, card, income source and envelope, then funds the envelopes, in one
-- transaction. A retry with the same operation ID returns the first result; a budget that
-- already holds accounts or envelopes is never added to.
CREATE OR REPLACE FUNCTION public.complete_budget_setup(p_budget_id bigint, p_operation_id uuid, p_plan jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior public.budget_setups; entry jsonb; position bigint; new_id bigint; opening numeric; amount numeric;
  allocations jsonb := '[]'; funded jsonb; result jsonb; today date := (p_plan->>'today')::date;
  created_accounts int := 0; created_cards int := 0; created_income int := 0; created_envelopes int := 0;
BEGIN
  PERFORM public.lock_budget_write(p_budget_id);
  IF p_operation_id IS NULL OR jsonb_typeof(p_plan) IS DISTINCT FROM 'object' OR today IS NULL
    OR jsonb_typeof(p_plan->'accounts') IS DISTINCT FROM 'array' OR jsonb_array_length(p_plan->'accounts') NOT BETWEEN 1 AND 30
    OR jsonb_typeof(p_plan->'cards') IS DISTINCT FROM 'array' OR jsonb_array_length(p_plan->'cards') > 30
    OR jsonb_typeof(p_plan->'income') IS DISTINCT FROM 'array' OR jsonb_array_length(p_plan->'income') > 20
    OR jsonb_typeof(p_plan->'envelopes') IS DISTINCT FROM 'array' OR jsonb_array_length(p_plan->'envelopes') NOT BETWEEN 1 AND 150
    OR jsonb_typeof(p_plan->'systemCategories') IS DISTINCT FROM 'array' OR jsonb_array_length(p_plan->'systemCategories') > 10 THEN
    RAISE EXCEPTION 'This setup could not be read. Review it and try again.' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.budget_setups WHERE account_id=p_budget_id FOR UPDATE;
  IF FOUND AND prior.status='complete' AND prior.operation_id=p_operation_id THEN
    RETURN jsonb_build_object('status','saved','result',prior.result);
  END IF;
  IF EXISTS (SELECT 1 FROM public.accounts WHERE account_id=p_budget_id)
    OR EXISTS (SELECT 1 FROM public.credit_cards WHERE account_id=p_budget_id)
    OR EXISTS (SELECT 1 FROM public.income_streams WHERE account_id=p_budget_id)
    OR EXISTS (SELECT 1 FROM public.categories WHERE account_id=p_budget_id AND NOT is_system AND NOT coalesce(is_buffer,false)) THEN
    RETURN jsonb_build_object('status','conflict','error','This budget already has accounts or envelopes, so setup did not add anything.');
  END IF;

  FOR entry, position IN SELECT value, ordinality FROM jsonb_array_elements(p_plan->'accounts') WITH ORDINALITY LOOP
    INSERT INTO public.accounts(user_id,account_id,name,balance,account_type,include_in_totals,sort_order)
    VALUES(auth.uid(),p_budget_id,entry->>'name',round((entry->>'balance')::numeric,2),entry->>'type',true,position-1);
    created_accounts := created_accounts+1;
  END LOOP;

  FOR entry, position IN SELECT value, ordinality FROM jsonb_array_elements(p_plan->'cards') WITH ORDINALITY LOOP
    IF (entry->>'owed')::numeric<0 OR (entry->>'limit')::numeric<(entry->>'owed')::numeric THEN
      RAISE EXCEPTION 'A card owes more than its limit. Review it and try again.' USING ERRCODE='22023'; END IF;
    INSERT INTO public.credit_cards(user_id,account_id,name,credit_limit,available_credit,current_balance,include_in_totals,sort_order,carried_debt_balance,carried_debt_as_of)
    VALUES(auth.uid(),p_budget_id,entry->>'name',(entry->>'limit')::numeric,(entry->>'limit')::numeric-(entry->>'owed')::numeric,(entry->>'owed')::numeric,
      NOT (entry->>'carried')::boolean,position-1,CASE WHEN (entry->>'carried')::boolean THEN (entry->>'owed')::numeric ELSE 0 END,today);
    created_cards := created_cards+1;
  END LOOP;

  FOR entry, position IN SELECT value, ordinality FROM jsonb_array_elements(p_plan->'income') WITH ORDINALITY LOOP
    INSERT INTO public.income_streams(account_id,name,annual_income,tax_rate,pay_frequency,include_extra_paychecks,include_in_budget,sort_order)
    VALUES(p_budget_id,entry->>'name',round((entry->>'annual')::numeric,2),0,entry->>'frequency',coalesce((entry->>'includeExtra')::boolean,true),true,position-1);
    created_income := created_income+1;
  END LOOP;

  FOR entry, position IN SELECT value, ordinality FROM jsonb_array_elements(p_plan->'envelopes') WITH ORDINALITY LOOP
    amount := round(coalesce((entry->>'monthly')::numeric,0),2);
    opening := round(coalesce((entry->>'opening')::numeric,0),2);
    IF amount<0 OR opening<0 OR coalesce((entry->>'fund')::numeric,0)<0 THEN
      RAISE EXCEPTION 'Envelope amounts cannot be negative.' USING ERRCODE='22023'; END IF;
    INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance,sort_order,notes,is_system,category_type,priority,monthly_target,annual_target)
    VALUES(auth.uid(),p_budget_id,entry->>'name',amount,opening,position-1,nullif(entry->>'notes',''),false,coalesce(entry->>'type','monthly_expense'),
      coalesce((entry->>'priority')::int,5),CASE WHEN coalesce(entry->>'type','monthly_expense')='monthly_expense' THEN amount END,
      CASE WHEN entry->>'type'='accumulation' THEN round((entry->>'annual')::numeric,2) END)
    RETURNING id INTO new_id;
    created_envelopes := created_envelopes+1;
    -- Savings someone already has is a starting balance, not this month's contribution.
    IF opening>0 THEN
      INSERT INTO public.category_balance_audit(category_id,account_id,user_id,old_balance,new_balance,change_amount,change_type,description,metadata)
      VALUES(new_id,p_budget_id,auth.uid(),0,opening,opening,'manual_edit','Starting balance from setup',jsonb_build_object('source','budget_setup','operation_id',p_operation_id));
    END IF;
    IF coalesce((entry->>'fund')::numeric,0)>0 THEN
      allocations := allocations||jsonb_build_array(jsonb_build_object('categoryId',new_id,'amount',round((entry->>'fund')::numeric,2)));
    END IF;
  END LOOP;

  -- Report-only labels so a paycheck or card payment never has to land in a spending envelope.
  FOR entry IN SELECT value FROM jsonb_array_elements(p_plan->'systemCategories') LOOP
    IF NOT EXISTS (SELECT 1 FROM public.categories WHERE account_id=p_budget_id AND is_system AND lower(name)=lower(entry->>'name')) THEN
      INSERT INTO public.categories(user_id,account_id,name,monthly_amount,current_balance,sort_order,notes,is_system)
      VALUES(auth.uid(),p_budget_id,entry->>'name',0,0,1000,entry->>'notes',true);
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_plan->'envelopes') e WHERE coalesce((e->>'opening')::numeric,0)>0)
    AND (SELECT coalesce(sum(balance),0) FROM public.accounts WHERE account_id=p_budget_id AND balance>0)
      < (SELECT sum(coalesce((e->>'opening')::numeric,0)) FROM jsonb_array_elements(p_plan->'envelopes') e) THEN
    RAISE EXCEPTION 'Starting balances add up to more than your accounts hold.' USING ERRCODE='22023';
  END IF;
  -- The shared money command enforces available money and records funding and history.
  IF jsonb_array_length(allocations)>0 THEN
    funded := public.run_envelope_command(p_budget_id,gen_random_uuid(),jsonb_build_object('kind','allocate','allocations',allocations,'month',date_trunc('month',today)::date));
    IF funded->>'status'<>'saved' THEN RAISE EXCEPTION 'Your envelopes could not be funded. Nothing was created.' USING ERRCODE='22023'; END IF;
  END IF;

  result := coalesce(p_plan->'summary','{}'::jsonb)||jsonb_build_object('accounts',created_accounts,'cards',created_cards,'income',created_income,
    'envelopes',created_envelopes,'funded',coalesce((funded->'result'->>'totalAmount')::numeric,0));
  INSERT INTO public.budget_setups(account_id,user_id,status,step,answers,result,milestones,operation_id,completed_at)
  VALUES(p_budget_id,auth.uid(),'complete',NULL,'{}',result,'{}',p_operation_id,now())
  ON CONFLICT(account_id) DO UPDATE SET user_id=auth.uid(),status='complete',step=NULL,answers='{}',result=excluded.result,milestones='{}',
    operation_id=excluded.operation_id,completed_at=now(),updated_at=now();
  RETURN jsonb_build_object('status','saved','result',result);
END $$;
REVOKE ALL ON FUNCTION public.complete_budget_setup(bigint,uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_budget_setup(bigint,uuid,jsonb) TO authenticated;

-- The daily setup allowance is counted from this table, so its feature name must be recordable.
ALTER TABLE public.ai_usage_tracking DROP CONSTRAINT IF EXISTS ai_usage_tracking_feature_type_check;
ALTER TABLE public.ai_usage_tracking ADD CONSTRAINT ai_usage_tracking_feature_type_check
  CHECK (feature_type IN ('chat','categorization','insights','reports','prediction','dashboard_insights','setup')) NOT VALID;
COMMIT;
