-- =====================================================
-- Migration 179: Let an AI agent make changes, and record every one
-- =====================================================
-- Description: An owner can now allow a connected AI app to change the budget.
--
--              agent_actions has one row for each thing an app was asked to do:
--              which app, who approved it, when, and what it sent.
--              agent_changes has one row for each record that changed, with its
--              values before and after. Triggers write it in the same step as the
--              change, so a change can't be saved without its record. Only these
--              functions can add to either table, and nothing can edit them.
--
--              Our server names the action it is working on in a request header.
--              change_budget_for_agent then runs the same guarded commands the app
--              uses, as the owner who approved the agent.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- What the owner chose on the approval page, until the app picks up its sign-in.
ALTER TABLE public.agent_codes ADD COLUMN IF NOT EXISTS can_write boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.agent_actions (
  id uuid PRIMARY KEY,
  budget_account_id bigint NOT NULL REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  -- The app's name and address are copied here, so they stay readable after it is disconnected.
  api_key_id uuid REFERENCES public.api_keys(id) ON DELETE SET NULL,
  app_name text NOT NULL,
  app_host text,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  tool text NOT NULL,
  request jsonb NOT NULL DEFAULT '{}',
  -- An action that stopped partway stays "started". Whatever it changed is still in agent_changes.
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'done', 'failed')),
  result text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS agent_actions_budget ON public.agent_actions(budget_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_actions_connection ON public.agent_actions(api_key_id);

CREATE TABLE IF NOT EXISTS public.agent_changes (
  id bigserial PRIMARY KEY,
  action_id uuid NOT NULL REFERENCES public.agent_actions(id) ON DELETE CASCADE,
  table_name text NOT NULL,
  record_id text,
  -- The transaction a split or tag belongs to.
  parent_id bigint,
  record_name text,
  operation text NOT NULL CHECK (operation IN ('added', 'changed', 'removed')),
  -- For a change, only what is different. Otherwise the whole record.
  before jsonb,
  after jsonb,
  -- What linked records were called at the time, such as {"categories:12": "Groceries"}.
  names jsonb NOT NULL DEFAULT '{}',
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS agent_changes_action ON public.agent_changes(action_id, id);

ALTER TABLE public.agent_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_actions, public.agent_changes FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.agent_changes_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.agent_actions, public.agent_changes TO service_role;

-- The action this request belongs to. Only our server's own key is believed.
CREATE OR REPLACE FUNCTION public.agent_action_id()
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN current_setting('role', true) = 'service_role'
    THEN (nullif(current_setting('request.headers', true), '')::jsonb->>'x-agent-action')::uuid END
$$;
REVOKE ALL ON FUNCTION public.agent_action_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agent_action_id() TO authenticated, service_role;

-- Same as migration 177, plus agents, whose changes are made as the owner.
CREATE OR REPLACE FUNCTION public.change_made_by()
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN public.agent_action_id() IS NOT NULL THEN 'agent' WHEN auth.uid() IS NULL THEN 'app' ELSE 'person' END
$$;
REVOKE ALL ON FUNCTION public.change_made_by() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_made_by() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.start_agent_action(p_budget bigint, p_key uuid, p_tool text, p_request jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.agent_action_id() IS NULL THEN
    RAISE EXCEPTION 'This change could not be recorded, so it was not started.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.agent_actions(id, budget_account_id, api_key_id, app_name, app_host, approved_by, tool, request)
  SELECT public.agent_action_id(), k.budget_account_id, k.id, k.name, k.agent_host, k.created_by, p_tool, coalesce(p_request, '{}')
  FROM public.api_keys k
  WHERE k.id = p_key AND k.budget_account_id = p_budget AND k.revoked_at IS NULL
    AND (k.expires_at IS NULL OR k.expires_at > now())
    AND jsonb_path_exists(k.permissions, '$[*] ? (@ like_regex ":write$")');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This connection is not allowed to change this budget.' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.start_agent_action(bigint, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_agent_action(bigint, uuid, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.finish_agent_action(p_done boolean, p_result text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.agent_actions SET status = CASE WHEN p_done THEN 'done' ELSE 'failed' END, result = left(p_result, 2000), finished_at = now()
  WHERE id = public.agent_action_id() AND status = 'started'
$$;
REVOKE ALL ON FUNCTION public.finish_agent_action(boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_agent_action(boolean, text) TO service_role;

-- Writes agent_changes. Does nothing for everyone else. The argument is the column
-- that says which budget a record is in, or transaction_id for parts of a transaction.
CREATE OR REPLACE FUNCTION public.record_agent_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  action uuid := public.agent_action_id();
  owner_column text := TG_ARGV[0];
  -- Bookkeeping, and copies of whole files or backups.
  left_out text[] := ARRAY['revision', 'updated_at', 'csv_data', 'csv_analysis', 'original_data', 'category_suggestion',
    'processing_tasks', 'backup_data', 'user_id', owner_column];
  was jsonb;
  is_now jsonb;
  whole jsonb;
  budget bigint;
  allowed bigint;
  parent bigint;
  title text;
  link record;
  linked text;
  names jsonb := '{}';
BEGIN
  IF action IS NULL THEN RETURN NULL; END IF;
  IF TG_OP <> 'INSERT' THEN was := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN is_now := to_jsonb(NEW); END IF;
  whole := coalesce(is_now, was);

  SELECT budget_account_id INTO allowed FROM public.agent_actions WHERE id = action;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This change could not be recorded, so it was not saved.' USING ERRCODE = '42501';
  END IF;
  IF owner_column = 'transaction_id' THEN
    parent := (whole->>'transaction_id')::bigint;
    SELECT t.budget_account_id, t.description INTO budget, title FROM public.transactions t WHERE t.id = parent;
  ELSE
    budget := (whole->>owner_column)::bigint;
    title := coalesce(whole->>'name', whole->>'display_name', whole->>'merchant_name', whole->>'description', whole->>'key');
  END IF;
  -- A part of a transaction that was just removed has no transaction left to look up.
  IF budget IS DISTINCT FROM allowed AND NOT (TG_OP = 'DELETE' AND budget IS NULL) THEN
    RAISE EXCEPTION 'An AI agent can only change the budget it was approved for.' USING ERRCODE = '42501';
  END IF;

  was := was - left_out;
  is_now := is_now - left_out;
  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(b.key, b.value), jsonb_object_agg(b.key, is_now->b.key) INTO was, is_now
    FROM jsonb_each(was) b WHERE b.value IS DISTINCT FROM is_now->b.key;
    IF was IS NULL THEN RETURN NULL; END IF;
  END IF;

  FOR link IN
    SELECT DISTINCT l.target, v.id FROM (VALUES
      ('category_id', 'categories'), ('linked_category_id', 'categories'), ('funding_category_id', 'categories'), ('suggested_category_id', 'categories'),
      ('account_id', 'accounts'), ('target_account_id', 'accounts'), ('linked_account_id', 'accounts'),
      ('credit_card_id', 'credit_cards'), ('target_credit_card_id', 'credit_cards'), ('linked_credit_card_id', 'credit_cards'),
      ('linked_loan_id', 'loans'), ('linked_non_cash_asset_id', 'non_cash_assets'), ('linked_goal_id', 'goals'), ('tag_id', 'tags')
    ) l(field, target)
    CROSS JOIN LATERAL (VALUES (was->>l.field), (is_now->>l.field)) v(id)
    WHERE v.id IS NOT NULL
  LOOP
    EXECUTE format('SELECT name FROM public.%I WHERE id = $1', link.target) INTO linked USING link.id::bigint;
    IF linked IS NOT NULL THEN names := names || jsonb_build_object(link.target || ':' || link.id, linked); END IF;
    IF title IS NULL AND link.target = 'categories' THEN title := linked; END IF;
  END LOOP;

  INSERT INTO public.agent_changes(action_id, table_name, record_id, parent_id, record_name, operation, before, after, names)
  VALUES (action, TG_TABLE_NAME, whole->>'id', parent, title,
    CASE TG_OP WHEN 'INSERT' THEN 'added' WHEN 'UPDATE' THEN 'changed' ELSE 'removed' END, was, is_now, names);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.record_agent_change() FROM PUBLIC, anon, authenticated;

-- Everything an agent, or an app with an API key, is able to change. A tool that
-- writes to another table has to add it here.
DO $triggers$
DECLARE
  target record;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('budget_accounts', 'id'), ('transactions', 'budget_account_id'), ('transaction_splits', 'transaction_id'), ('transaction_tags', 'transaction_id'),
    ('categories', 'account_id'), ('category_monthly_funding', 'account_id'), ('accounts', 'account_id'), ('credit_cards', 'account_id'),
    ('loans', 'account_id'), ('non_cash_assets', 'account_id'), ('goals', 'account_id'), ('income_streams', 'account_id'),
    ('pending_checks', 'account_id'), ('settings', 'account_id'), ('user_feature_flags', 'account_id'), ('queued_imports', 'account_id'),
    ('automatic_import_setups', 'account_id'), ('csv_import_templates', 'account_id'), ('merchant_groups', 'account_id'),
    ('merchant_mappings', 'account_id'), ('merchant_category_rules', 'account_id'), ('tags', 'account_id'), ('tag_rules', 'account_id'),
    ('recurring_transactions', 'budget_account_id'), ('recurring_charges', 'budget_account_id'), ('account_users', 'account_id'),
    ('account_invitations', 'account_id'), ('user_backups', 'account_id')
  ) t(name, owner_column) LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER record_agent_change AFTER INSERT OR UPDATE OR DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.record_agent_change(%L)', target.name, target.owner_column);
  END LOOP;
END
$triggers$;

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
