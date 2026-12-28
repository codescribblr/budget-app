-- =====================================================
-- Migration 187: Safer balance updates from AI apps, and an upload-only choice
-- =====================================================
-- Description: What is owed on a card can now be saved by itself. Before, it was
--              always worked out as the limit less the available credit, which is
--              wrong while a charge is pending.
--
--              account_checks keeps one row each time an account was compared with
--              the bank: when, what it showed, and how that went. Only an agent's
--              recorded action can add one, and nothing can edit or delete one.
--
--              An owner can let an app only update balances and upload transactions.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- What the owner chose on the approval page, when it is less than can_write.
ALTER TABLE public.agent_codes ADD COLUMN IF NOT EXISTS uploads_only boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.account_checks (
  id bigserial PRIMARY KEY,
  budget_account_id bigint NOT NULL REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  action_id uuid REFERENCES public.agent_actions(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('bank_account', 'credit_card', 'loan', 'other_asset')),
  -- Which account, card, loan or asset. It can be in any of four tables, so there is no link.
  record_id bigint NOT NULL,
  -- Balances and transactions are checked and fall behind separately.
  topic text NOT NULL CHECK (topic IN ('balance', 'transactions')),
  -- "skip" says nobody needs to check this one, until a "resume".
  result text NOT NULL CHECK (result IN ('verified', 'failed', 'skip', 'resume')),
  -- When the bank showed this. checked_at is when it was saved here.
  observed_at timestamptz,
  balance numeric(12,2),
  -- Every transaction posted on these days was sent, both days included.
  covers_from date,
  covers_to date,
  added integer,
  duplicates integer,
  pending integer,
  source text,
  problem text,
  note text,
  checked_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT account_checks_complete CHECK (result <> 'verified' OR CASE topic
    WHEN 'balance' THEN observed_at IS NOT NULL AND balance IS NOT NULL
    ELSE covers_from IS NOT NULL AND covers_to IS NOT NULL AND covers_from <= covers_to END)
);
CREATE INDEX IF NOT EXISTS account_checks_latest ON public.account_checks(budget_account_id, kind, record_id, topic, result);
CREATE INDEX IF NOT EXISTS account_checks_action ON public.account_checks(action_id);
ALTER TABLE public.account_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_checks FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.account_checks_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.account_checks TO service_role;

-- The newest check of each kind for each account. What the bank showed last counts,
-- even when something seen earlier was sent after it.
CREATE OR REPLACE FUNCTION public.latest_account_checks(p_budget bigint)
RETURNS SETOF public.account_checks LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT DISTINCT ON (c.kind, c.record_id, c.topic, c.result) c.* FROM public.account_checks c
  WHERE c.budget_account_id = p_budget
  ORDER BY c.kind, c.record_id, c.topic, c.result, COALESCE(c.observed_at, c.checked_at) DESC, c.id DESC
$$;
REVOKE ALL ON FUNCTION public.latest_account_checks(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.latest_account_checks(bigint) TO service_role;

-- Adds checks. Only change_budget_for_agent calls this, after it locked the budget.
CREATE OR REPLACE FUNCTION public.save_account_checks(p_budget bigint, p_checks jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  entry public.account_checks;
  found_id bigint;
BEGIN
  FOR entry IN SELECT * FROM jsonb_populate_recordset(NULL::public.account_checks, p_checks) LOOP
    EXECUTE format('SELECT id FROM public.%I WHERE id = $1 AND account_id = $2', CASE entry.kind
      WHEN 'bank_account' THEN 'accounts' WHEN 'credit_card' THEN 'credit_cards' WHEN 'loan' THEN 'loans' ELSE 'non_cash_assets' END)
      INTO found_id USING entry.record_id, p_budget;
    IF found_id IS NULL THEN RAISE EXCEPTION 'That account is no longer in this budget.' USING ERRCODE = '22023'; END IF;
    IF entry.observed_at > now() + interval '5 minutes' THEN
      RAISE EXCEPTION 'The time the bank was checked is in the future.' USING ERRCODE = '22023';
    END IF;
    -- A repeat, or something seen earlier, never replaces what was seen later.
    CONTINUE WHEN entry.topic = 'balance' AND entry.result = 'verified' AND EXISTS (
      SELECT 1 FROM public.account_checks c WHERE c.budget_account_id = p_budget AND c.kind = entry.kind AND c.record_id = entry.record_id
        AND c.topic = 'balance' AND c.result = 'verified' AND (c.observed_at > entry.observed_at OR (c.observed_at, c.balance) = (entry.observed_at, entry.balance)));
    INSERT INTO public.account_checks(budget_account_id, action_id, kind, record_id, topic, result, observed_at, balance,
      covers_from, covers_to, added, duplicates, pending, source, problem, note)
    VALUES (p_budget, public.agent_action_id(), entry.kind, entry.record_id, entry.topic, entry.result, entry.observed_at, entry.balance,
      entry.covers_from, entry.covers_to, entry.added, entry.duplicates, entry.pending, entry.source, entry.problem, entry.note);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.save_account_checks(bigint, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Same as migration 152, except for what is owed on a card.
CREATE OR REPLACE FUNCTION public.save_guarded_account(p_budget_id bigint, p_kind text,
  p_id bigint, p_revision uuid, p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old_row jsonb; new_row jsonb; cash public.accounts; card public.credit_cards;
BEGIN
  -- This narrow definer function also permits owners without account_users rows
  -- to insert their audit record. No arbitrary SQL/table name is accepted.
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.budget_accounts b WHERE b.id=p_budget_id AND b.deleted_at IS NULL
      AND (b.owner_id=auth.uid() OR EXISTS (
        SELECT 1 FROM public.account_users u WHERE u.account_id=b.id
          AND u.user_id=auth.uid() AND u.status='active' AND u.role IN ('owner','editor')))
  ) THEN RAISE EXCEPTION 'No write access to this budget' USING ERRCODE='42501'; END IF;
  IF p_revision IS NULL OR p_kind NOT IN ('account','card') OR p_kind IS NULL
    OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch='{}'::jsonb THEN
    RAISE EXCEPTION 'Invalid guarded update' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k <> ALL (
    CASE p_kind WHEN 'account' THEN ARRAY['name','balance','account_type','include_in_totals','sort_order']
    ELSE ARRAY['name','credit_limit','available_credit','current_balance','include_in_totals','sort_order','statement_balance','statement_balance_as_of','carried_debt_balance','carried_debt_as_of'] END
  )) THEN RAISE EXCEPTION 'Unsupported field' USING ERRCODE='22023'; END IF;
  IF (p_patch ? 'name' AND (jsonb_typeof(p_patch->'name') <> 'string' OR length(btrim(p_patch->>'name')) NOT BETWEEN 1 AND 100))
    OR (p_patch ? 'include_in_totals' AND jsonb_typeof(p_patch->'include_in_totals') <> 'boolean')
    OR (p_patch ? 'account_type' AND (p_patch->>'account_type' IS NULL OR p_patch->>'account_type' NOT IN ('checking','savings','cash')))
    OR EXISTS (SELECT 1 FROM jsonb_each(p_patch) e WHERE e.key IN ('balance','credit_limit','available_credit','current_balance','sort_order')
      AND jsonb_typeof(e.value) <> 'number') THEN
    RAISE EXCEPTION 'Invalid account details' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(p_patch) e WHERE e.key IN ('balance','credit_limit','available_credit','current_balance')
    AND (abs((e.value::text)::numeric)>99999999.99 OR (e.value::text)::numeric<>round((e.value::text)::numeric,2)))
    OR (p_patch ? 'credit_limit' AND (p_patch->>'credit_limit')::numeric<0) THEN
    RAISE EXCEPTION 'Invalid monetary amount' USING ERRCODE='22023';
  END IF;

  IF p_patch ? 'carried_debt_balance' AND p_patch->'carried_debt_balance'<>'null' THEN
    IF jsonb_typeof(p_patch->'carried_debt_balance')<>'number' OR (p_patch->>'carried_debt_balance')::numeric<0
      OR (p_patch->>'carried_debt_balance')::numeric>99999999.99 OR (p_patch->>'carried_debt_balance')::numeric<>round((p_patch->>'carried_debt_balance')::numeric,2) THEN
      RAISE EXCEPTION 'Enter a nonnegative carried balance with at most two decimals.' USING ERRCODE='22023'; END IF;
  END IF;
  IF p_kind='account' THEN
    SELECT * INTO cash FROM public.accounts WHERE id=p_id AND account_id=p_budget_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
    old_row:=to_jsonb(cash);
    IF cash.revision<>p_revision THEN RETURN jsonb_build_object('status','conflict','latest',old_row); END IF;
    cash:=jsonb_populate_record(cash,p_patch);
    UPDATE public.accounts SET name=cash.name, balance=cash.balance, account_type=cash.account_type,
      include_in_totals=cash.include_in_totals, sort_order=cash.sort_order, updated_at=now()
      WHERE id=p_id AND account_id=p_budget_id RETURNING to_jsonb(accounts.*) INTO new_row;
    IF (old_row->>'balance')::numeric<>(new_row->>'balance')::numeric THEN
      INSERT INTO public.account_balance_audit(account_id,budget_account_id,user_id,old_balance,new_balance,change_amount,change_type)
      VALUES(p_id,p_budget_id,auth.uid(),(old_row->>'balance')::numeric,(new_row->>'balance')::numeric,
        (new_row->>'balance')::numeric-(old_row->>'balance')::numeric,'manual_edit');
    END IF;
  ELSE
    SELECT * INTO card FROM public.credit_cards WHERE id=p_id AND account_id=p_budget_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
    old_row:=to_jsonb(card);
    IF card.revision<>p_revision THEN RETURN jsonb_build_object('status','conflict','latest',old_row); END IF;
    card:=jsonb_populate_record(card,p_patch);
    IF (card.carried_debt_balance IS NULL)<>(card.carried_debt_as_of IS NULL) OR card.carried_debt_as_of>current_date THEN
      RAISE EXCEPTION 'Record the carried balance and its review date together.' USING ERRCODE='22023'; END IF;
    -- What is owed is the limit less the available credit, unless the bank says otherwise.
    -- Pending charges lower the available credit before they are owed, so a change to
    -- anything else, such as the name, leaves both amounts alone.
    IF NOT p_patch ? 'current_balance' AND (card.credit_limit,card.available_credit) IS DISTINCT FROM
      ((old_row->>'credit_limit')::numeric,(old_row->>'available_credit')::numeric) THEN
      card.current_balance:=card.credit_limit-card.available_credit;
    END IF;
    UPDATE public.credit_cards SET name=card.name, credit_limit=card.credit_limit, available_credit=card.available_credit,
      current_balance=card.current_balance, include_in_totals=card.include_in_totals,
      sort_order=card.sort_order, statement_balance=card.statement_balance, statement_balance_as_of=card.statement_balance_as_of,
      carried_debt_balance=card.carried_debt_balance,carried_debt_as_of=card.carried_debt_as_of,
      updated_at=now() WHERE id=p_id AND account_id=p_budget_id RETURNING to_jsonb(credit_cards.*) INTO new_row;
    IF (old_row->'available_credit',old_row->'current_balance') IS DISTINCT FROM (new_row->'available_credit',new_row->'current_balance') THEN
      INSERT INTO public.credit_card_balance_audit(credit_card_id,budget_account_id,user_id,old_available_credit,new_available_credit,change_amount,change_type,metadata)
      VALUES(p_id,p_budget_id,auth.uid(),(old_row->>'available_credit')::numeric,(new_row->>'available_credit')::numeric,
        (new_row->>'available_credit')::numeric-(old_row->>'available_credit')::numeric,'manual_edit',
        jsonb_build_object('old_outstanding',(old_row->>'current_balance')::numeric,'new_outstanding',(new_row->>'current_balance')::numeric));
    END IF;
  END IF;
  RETURN jsonb_build_object('status','saved','record',new_row,'previous',old_row);
END $$;
REVOKE ALL ON FUNCTION public.save_guarded_account(bigint,text,bigint,uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_guarded_account(bigint,text,bigint,uuid,jsonb) TO authenticated;

-- Same as migration 179, plus checks.
-- Makes a list of changes, or none of them. p_expected holds the version of each
-- record the server looked at, such as {"categories:12": "<revision>"}, so an agent
-- never overwrites something that changed in the meantime. Each step has a "do":
--   transaction      id, patch            See save_transaction_command.
--   money            command              See run_envelope_command.
--   record           table, id, patch     See save_guarded_record.
--   account          kind, id, patch      See save_guarded_account.
--   goal             values               See create_guided_goal.
--   envelope         values               A new, empty envelope.
--   income           values               A new source of income.
--   import           batchId, items       See approve_import_chunk. Reports rows it could not add.
--   checks           checks               See save_account_checks.
-- Nothing here deletes a record.
CREATE OR REPLACE FUNCTION public.change_budget_for_agent(p_budget bigint, p_steps jsonb, p_expected jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  approver uuid;
  entry record;
  step jsonb;
  item jsonb;
  outcome jsonb;
  results jsonb := '[]';
  version uuid;
  new_id bigint;
BEGIN
  SELECT approved_by INTO approver FROM public.agent_actions
  WHERE id = public.agent_action_id() AND budget_account_id = p_budget AND status = 'started';
  IF approver IS NULL THEN
    RAISE EXCEPTION 'This change could not be recorded, so it was not made.' USING ERRCODE = '42501';
  END IF;
  -- These last until this request ends.
  PERFORM set_config('request.jwt.claim.sub', approver::text, true),
    set_config('request.jwt.claims', jsonb_build_object('sub', approver, 'role', 'authenticated')::text, true);
  -- Also checks that this person may still edit the budget.
  PERFORM public.lock_budget_write(p_budget);

  FOR entry IN SELECT split_part(e.key, ':', 1) AS source, split_part(e.key, ':', 2)::bigint AS id, e.value::uuid AS version
    FROM jsonb_each_text(p_expected) e ORDER BY e.key
  LOOP
    EXECUTE format('SELECT revision FROM public.%I WHERE id = $1 AND %I = $2 FOR UPDATE', entry.source,
      CASE WHEN entry.source = 'transactions' THEN 'budget_account_id' ELSE 'account_id' END) INTO version USING entry.id, p_budget;
    IF version IS DISTINCT FROM entry.version THEN
      RAISE EXCEPTION 'Something changed while this was being saved, so nothing was changed. Look it up again and retry.' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  FOR step IN SELECT value FROM jsonb_array_elements(p_steps) LOOP
    item := step->'values';
    CASE step->>'do'
      WHEN 'transaction' THEN
        SELECT revision INTO version FROM public.transactions WHERE id = (step->>'id')::bigint AND budget_account_id = p_budget;
        outcome := public.save_transaction_command(p_budget, (step->>'id')::bigint, version, step->'patch', false, NULL);
      WHEN 'money' THEN
        item := step->'command';
        -- This asks for the version it replaces. p_expected already checked it.
        IF item->>'kind' = 'set-balance' THEN
          SELECT revision INTO version FROM public.categories WHERE id = (item->>'categoryId')::bigint AND account_id = p_budget;
          item := item || jsonb_build_object('expectedRevisions', jsonb_build_object(item->>'categoryId', version));
        END IF;
        outcome := public.run_envelope_command(p_budget, gen_random_uuid(), item);
      WHEN 'record' THEN
        EXECUTE format('SELECT revision FROM public.%I WHERE id = $1 AND account_id = $2', step->>'table') INTO version USING (step->>'id')::bigint, p_budget;
        outcome := public.save_guarded_record(p_budget, step->>'table', (step->>'id')::bigint, version, step->'patch', false);
      WHEN 'account' THEN
        EXECUTE format('SELECT revision FROM public.%I WHERE id = $1 AND account_id = $2', CASE step->>'kind' WHEN 'card' THEN 'credit_cards' ELSE 'accounts' END)
          INTO version USING (step->>'id')::bigint, p_budget;
        outcome := public.save_guarded_account(p_budget, step->>'kind', (step->>'id')::bigint, version, step->'patch');
      WHEN 'goal' THEN
        outcome := jsonb_build_object('status', 'saved', 'id', public.create_guided_goal(p_budget, item));
      WHEN 'envelope' THEN
        INSERT INTO public.categories(user_id, account_id, name, monthly_amount, current_balance, sort_order, notes, category_type, monthly_target, annual_target, target_balance)
        SELECT approver, p_budget, item->>'name', (item->>'monthly_amount')::numeric, 0,
          (SELECT coalesce(max(c.sort_order), -1) + 1 FROM public.categories c WHERE c.account_id = p_budget),
          item->>'notes', item->>'category_type', (item->>'monthly_target')::numeric, (item->>'annual_target')::numeric, (item->>'target_balance')::numeric
        RETURNING id INTO new_id;
        outcome := jsonb_build_object('status', 'saved', 'id', new_id);
      WHEN 'income' THEN
        INSERT INTO public.income_streams(account_id, name, annual_income, tax_rate, pay_frequency, include_extra_paychecks, pre_tax_deduction_items, include_in_budget, sort_order)
        SELECT p_budget, item->>'name', (item->>'annual_income')::numeric, (item->>'tax_rate')::numeric, item->>'pay_frequency',
          (item->>'include_extra_paychecks')::boolean, to_jsonb((item->'pre_tax_deduction_items')::text), (item->>'include_in_budget')::boolean,
          (SELECT coalesce(max(s.sort_order), -1) + 1 FROM public.income_streams s WHERE s.account_id = p_budget)
        RETURNING id INTO new_id;
        outcome := jsonb_build_object('status', 'saved', 'id', new_id);
      WHEN 'import' THEN
        outcome := public.approve_import_chunk(p_budget, step->>'batchId', step->'items') || '{"status":"saved"}';
        IF (outcome->>'imported')::integer > 0 THEN PERFORM public.finish_import_refresh(p_budget); END IF;
      WHEN 'checks' THEN
        PERFORM public.save_account_checks(p_budget, step->'checks');
        outcome := '{"status":"saved"}';
      ELSE
        RAISE EXCEPTION 'Unknown kind of change.' USING ERRCODE = '22023';
    END CASE;
    IF outcome->>'status' IS DISTINCT FROM 'saved' THEN
      RAISE EXCEPTION '%', coalesce(outcome->>'error', 'Something changed while this was being saved, so nothing was changed. Look it up again and retry.')
        USING ERRCODE = '22023';
    END IF;
    results := results || jsonb_build_array(outcome);
  END LOOP;
  RETURN results;
END $$;
REVOKE ALL ON FUNCTION public.change_budget_for_agent(bigint, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_budget_for_agent(bigint, jsonb, jsonb) TO service_role;

COMMIT;
