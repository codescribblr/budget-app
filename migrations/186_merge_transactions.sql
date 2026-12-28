-- =====================================================
-- Migration 186: Merging duplicates moves envelope money in one step
-- =====================================================
-- Description: The duplicate finder in Settings read each envelope's balance, did
--              the math on our server and wrote the result back, then deleted the
--              other transactions one by one. Anything else that changed the
--              envelope in between was lost, and a failure partway left some of
--              it done.
--
--              This does it all together, or not at all. The money moves with the
--              same command the rest of the app uses. merge_duplicate_pair is for
--              two entries from one account. This takes any number, from anywhere.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Keeps p_keep with the details in p_patch, and removes p_others. See
-- save_transaction_command for p_patch. The total stays what it was.
CREATE OR REPLACE FUNCTION public.merge_transactions(p_budget bigint, p_keep bigint, p_others bigint[], p_patch jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  everyone bigint[] := p_keep || p_others;
  last_history bigint;
  operation uuid;
  operations uuid[] := '{}';
  item public.transactions;
BEGIN
  PERFORM public.lock_budget_write(p_budget);
  IF (SELECT count(*) FROM public.transactions t WHERE t.budget_account_id = p_budget AND t.id = ANY(everyone)) IS DISTINCT FROM cardinality(everyone) THEN
    RAISE EXCEPTION 'One of these transactions is no longer available. Search again.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(a.id), 0) INTO last_history FROM public.category_balance_audit a;

  -- The one that stays answers for every import, so none of them can come in again.
  WITH moved AS (DELETE FROM public.imported_transaction_links l WHERE l.transaction_id = ANY(everyone) RETURNING l.imported_transaction_id)
  INSERT INTO public.imported_transaction_links(imported_transaction_id, transaction_id) SELECT DISTINCT m.imported_transaction_id, p_keep FROM moved m;

  FOR item IN SELECT t.* FROM public.transactions t WHERE t.budget_account_id = p_budget AND t.id = ANY(everyone) ORDER BY t.id = p_keep, t.id LOOP
    operation := gen_random_uuid();
    operations := operations || operation;
    IF public.save_transaction_command(p_budget, item.id, item.revision,
      CASE WHEN item.id = p_keep THEN p_patch || jsonb_build_object('total_amount', item.total_amount) ELSE '{}' END,
      item.id <> p_keep, operation)->>'status' IS DISTINCT FROM 'saved' THEN
      RAISE EXCEPTION 'These transactions changed during the merge.' USING ERRCODE = '40001';
    END IF;
  END LOOP;

  UPDATE public.category_balance_audit a SET change_type = 'transaction_merge', metadata = a.metadata || jsonb_build_object('merged_transaction_ids', everyone)
  WHERE a.id > last_history AND a.account_id = p_budget AND (a.metadata->>'operation_id')::uuid = ANY(operations);
END $$;
REVOKE ALL ON FUNCTION public.merge_transactions(bigint, bigint, bigint[], jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_transactions(bigint, bigint, bigint[], jsonb) TO authenticated;

COMMIT;
