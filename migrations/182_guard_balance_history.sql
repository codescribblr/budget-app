-- =====================================================
-- Migration 182: Guard balance history, and let a restore replace snapshots
-- =====================================================
-- Description: Viewers can't change a balance, but they could add made-up
--              entries to its history. Adding one now takes the same access as
--              changing the balance. An entry must still carry the name of the
--              person adding it.
--
--              Restoring a backup deletes the budget's net worth snapshots
--              before it adds the saved ones. Nobody was allowed to delete
--              them, so the old ones stayed and the saved ones for those dates
--              were skipped. Owners and editors, who can restore, now can.
--
--              The history tables still have no delete policy, on purpose. A
--              restore clears them by deleting the accounts, cards, loans,
--              assets and envelopes they belong to.
-- Date: 2026-12-28
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS "Users can insert audit records for their account categories" ON public.category_balance_audit;
DROP POLICY IF EXISTS "Owners and editors can add envelope history" ON public.category_balance_audit;
CREATE POLICY "Owners and editors can add envelope history" ON public.category_balance_audit
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_account_write_access(account_id) AND user_id = auth.uid());

DROP POLICY IF EXISTS "Users can insert account audit records" ON public.account_balance_audit;
DROP POLICY IF EXISTS "Owners and editors can add account history" ON public.account_balance_audit;
CREATE POLICY "Owners and editors can add account history" ON public.account_balance_audit
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_account_write_access(budget_account_id) AND user_id = auth.uid());

DROP POLICY IF EXISTS "Users can insert credit card audit records" ON public.credit_card_balance_audit;
DROP POLICY IF EXISTS "Owners and editors can add credit card history" ON public.credit_card_balance_audit;
CREATE POLICY "Owners and editors can add credit card history" ON public.credit_card_balance_audit
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_account_write_access(budget_account_id) AND user_id = auth.uid());

DROP POLICY IF EXISTS "Users can insert loan audit records" ON public.loan_balance_audit;
DROP POLICY IF EXISTS "Owners and editors can add loan history" ON public.loan_balance_audit;
CREATE POLICY "Owners and editors can add loan history" ON public.loan_balance_audit
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_account_write_access(budget_account_id) AND user_id = auth.uid());

DROP POLICY IF EXISTS "Users can insert asset audit records" ON public.asset_value_audit;
DROP POLICY IF EXISTS "Owners and editors can add asset history" ON public.asset_value_audit;
CREATE POLICY "Owners and editors can add asset history" ON public.asset_value_audit
  FOR INSERT TO authenticated
  WITH CHECK (public.user_has_account_write_access(budget_account_id) AND user_id = auth.uid());

DROP POLICY IF EXISTS "Owners and editors can delete net worth snapshots" ON public.net_worth_snapshots;
CREATE POLICY "Owners and editors can delete net worth snapshots" ON public.net_worth_snapshots
  FOR DELETE TO authenticated USING (public.user_has_account_write_access(budget_account_id));

COMMIT;
