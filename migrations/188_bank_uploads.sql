-- Transactions an AI agent uploads. Each one has a fingerprint that starts with "bank:",
-- so downloads that overlap, retries and uploads at the same moment add it once.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX IF NOT EXISTS bank_queue_transaction ON public.queued_imports(account_id, hash) WHERE hash LIKE 'bank:%';

-- Puts transactions in the review queue. Only change_budget_for_agent calls this, after it
-- locked the budget. Envelopes and balances don't change until a person approves them.
--   rows        The transactions, as queued_imports columns.
--   file        What the first one added keeps about the whole file: csv_data, csv_analysis and so on.
--   bring_back  Ids of ones that were left out before and should wait for review again.
CREATE OR REPLACE FUNCTION public.save_bank_upload(p_budget bigint, p_upload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  setup bigint;
  added jsonb;
  brought_back jsonb;
  file public.queued_imports := jsonb_populate_record(NULL::public.queued_imports, coalesce(p_upload->'file', '{}'));
BEGIN
  IF EXISTS (SELECT 1 FROM jsonb_populate_recordset(NULL::public.queued_imports, p_upload->'rows') r
    WHERE r.hash IS NULL OR r.hash NOT LIKE 'bank:%' OR r.amount IS NULL OR r.amount <= 0
      OR num_nonnulls(r.target_account_id, r.target_credit_card_id) <> 1
      OR NOT (EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = r.target_account_id AND a.account_id = p_budget)
        OR EXISTS (SELECT 1 FROM public.credit_cards c WHERE c.id = r.target_credit_card_id AND c.account_id = p_budget))) THEN
    RAISE EXCEPTION 'That account is no longer in this budget.' USING ERRCODE = '22023';
  END IF;

  SELECT min(s.id) INTO setup FROM public.automatic_import_setups s WHERE s.account_id = p_budget AND s.source_type = 'manual';
  IF setup IS NULL THEN
    INSERT INTO public.automatic_import_setups(account_id, user_id, created_by, source_type, source_identifier, integration_name, is_active, is_historical, source_config)
    VALUES (p_budget, auth.uid(), auth.uid(), 'manual', 'manual-' || p_budget, 'Manual Upload', true, false, '{}') RETURNING id INTO setup;
  END IF;

  WITH fresh AS (
    SELECT r.*, row_number() OVER () AS n
    FROM jsonb_populate_recordset(NULL::public.queued_imports, p_upload->'rows') r
    WHERE NOT EXISTS (SELECT 1 FROM public.queued_imports q WHERE q.account_id = p_budget AND q.hash = r.hash)
      -- A person deleted it from the queue, which remembers it here.
      AND NOT EXISTS (SELECT 1 FROM public.imported_transactions i WHERE i.account_id = p_budget AND i.hash = r.hash)
  ), saved AS (
    INSERT INTO public.queued_imports(account_id, import_setup_id, transaction_date, description, merchant, suggested_merchant, amount, transaction_type,
      hash, original_data, target_account_id, target_credit_card_id, status, is_historical, source_batch_id,
      csv_data, csv_analysis, csv_fingerprint, csv_file_name, processing_tasks)
    SELECT p_budget, setup, f.transaction_date, f.description, f.merchant, f.merchant, f.amount, f.transaction_type,
      f.hash, f.original_data, f.target_account_id, f.target_credit_card_id, 'pending', coalesce(f.is_historical, false), f.source_batch_id,
      CASE WHEN f.n = 1 THEN file.csv_data END, CASE WHEN f.n = 1 THEN file.csv_analysis END, CASE WHEN f.n = 1 THEN file.csv_fingerprint END,
      CASE WHEN f.n = 1 THEN file.csv_file_name END, CASE WHEN f.n = 1 THEN file.processing_tasks END
    FROM fresh f ORDER BY f.n
    ON CONFLICT (account_id, hash) WHERE hash LIKE 'bank:%' DO NOTHING
    RETURNING hash
  )
  SELECT coalesce(jsonb_agg(hash), '[]') INTO added FROM saved;

  WITH saved AS (
    UPDATE public.queued_imports q SET status = 'pending', reviewed_at = NULL, reviewed_by = NULL, updated_at = now()
    WHERE q.account_id = p_budget AND q.status = 'rejected'
      AND q.id IN (SELECT value::bigint FROM jsonb_array_elements_text(coalesce(p_upload->'bring_back', '[]')))
    RETURNING q.id
  )
  SELECT coalesce(jsonb_agg(id), '[]') INTO brought_back FROM saved;
  RETURN jsonb_build_object('status', 'saved', 'added', added, 'brought_back', brought_back);
END $$;
REVOKE ALL ON FUNCTION public.save_bank_upload(bigint, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Same as migration 187, plus uploads.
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
--   upload           upload               See save_bank_upload.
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
      WHEN 'upload' THEN
        outcome := public.save_bank_upload(p_budget, step->'upload');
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
