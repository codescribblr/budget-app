-- =====================================================
-- Migration 203: What an undo leaves, and who can read parts of purchases
-- =====================================================
-- Description: Money that was set aside in a new envelope after a move can come
--              from an account that moved. When the move is undone, that budget
--              holds more in envelopes than it has. Now undoing a move, or
--              asking whether it can be, also says what each budget has
--              available before and after, so that the page can warn about it.
--
--              No migration ever said who can read transaction_splits and
--              imported_transaction_links. The live database has rules for them
--              that were made by hand, so nothing changes there. A database
--              that was built from these migrations gets them here: whoever can
--              open the purchase's budget can read them, and whoever can edit it
--              can change them.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Undoes a move and says so, with what each budget has available before and after. When something is in the way it changes nothing and says what,
-- and with p_try it never changes anything.
CREATE OR REPLACE FUNCTION public.try_account_move_undo(p_move public.account_moves, p_try boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_result jsonb;
  v_links text;
  v_from numeric := public.budget_available_money(p_move.from_budget);
  v_to numeric := public.budget_available_money(p_move.to_budget);
BEGIN
  v_result := public.run_account_move_undo(p_move);
  IF v_result ? 'undone' THEN
    v_result := v_result || jsonb_build_object('available', jsonb_build_object(
      'from', jsonb_build_object('before', v_from, 'after', public.budget_available_money(p_move.from_budget)),
      'to', jsonb_build_object('before', v_to, 'after', public.budget_available_money(p_move.to_budget))));
  END IF;
  IF p_try OR v_result ? 'problem' THEN RAISE EXCEPTION 'Only a try' USING ERRCODE = 'MV002'; END IF;
  UPDATE public.account_moves SET undone_at = now() WHERE id = p_move.id;
  DELETE FROM public.account_move_rows WHERE move_id = p_move.id;
  RETURN v_result;
EXCEPTION
  WHEN SQLSTATE 'MV002' THEN RETURN v_result;
  WHEN SQLSTATE 'MV001' OR integrity_constraint_violation THEN
    GET STACKED DIAGNOSTICS v_links = PG_EXCEPTION_DETAIL;
    RETURN jsonb_build_object('problem', 'used', 'why', SQLERRM, 'links', CASE WHEN SQLSTATE = 'MV001' AND v_links <> '' THEN v_links::jsonb ELSE '{}' END);
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['transaction_splits', 'imported_transaction_links'] LOOP
    CONTINUE WHEN (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = format('public.%I', t)::regclass);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "People who can open the budget can read these" ON public.%1$I FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.transactions p WHERE p.id = %1$I.transaction_id AND public.user_has_account_access(p.budget_account_id)))', t);
    EXECUTE format('CREATE POLICY "People who can edit the budget can change these" ON public.%1$I FOR ALL TO authenticated
      USING (EXISTS (SELECT 1 FROM public.transactions p WHERE p.id = %1$I.transaction_id AND public.user_has_account_write_access(p.budget_account_id)))
      WITH CHECK (EXISTS (SELECT 1 FROM public.transactions p WHERE p.id = %1$I.transaction_id AND public.user_has_account_write_access(p.budget_account_id)))', t);
  END LOOP;
END $$;

COMMIT;
