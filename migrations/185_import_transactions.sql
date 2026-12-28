-- =====================================================
-- Migration 185: Imports move envelope money in one step
-- =====================================================
-- Description: Approving imported transactions on the older review screen, or
--              through our API, read each envelope's balance, did the math on our
--              server and wrote the result back. Anything else that changed the
--              envelope in between was lost, and a failure partway left
--              transactions saved without their money moved.
--
--              This saves the transactions, their splits, the envelope balances,
--              the balance history and the import records together, or none of
--              them. The money moves with the same command the rest of the app uses.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- p_rows: [{hash, amount, merchant, metadata, patch}]. See save_transaction_command for patch.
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
    patch := item->'patch' || jsonb_build_object('tag_ids', (SELECT coalesce(jsonb_agg(t.id), '[]') FROM public.tags t
      WHERE t.account_id = p_budget AND item->'patch'->'tag_ids' @> to_jsonb(t.id)));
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
      IF patch->'tag_ids' = '[]' THEN DELETE FROM public.transaction_tags WHERE transaction_id = saved_id; END IF;
    END IF;
    INSERT INTO public.imported_transaction_links(imported_transaction_id, transaction_id) VALUES (record_id, saved_id);
    imported := imported + 1;
  END LOOP;
  -- The report lists them in the order they were sent.
  RETURN jsonb_build_object('imported', imported, 'skippedItems', (
    SELECT coalesce(jsonb_agg(jsonb_build_object('description', e.value->'patch'->>'description', 'reason', 'Already imported') ORDER BY e.ordinality), '[]')
    FROM jsonb_array_elements(p_rows) WITH ORDINALITY e WHERE e.ordinality = ANY(skipped)));
END $$;
REVOKE ALL ON FUNCTION public.import_transactions(bigint, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_transactions(bigint, text, text, jsonb) TO authenticated, service_role;

COMMIT;
