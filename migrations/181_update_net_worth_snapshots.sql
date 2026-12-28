-- =====================================================
-- Migration 181: Let a balance change update today's net worth snapshot
-- =====================================================
-- Description: A budget has one net worth snapshot a day. Owners and editors
--              could add it but not update it, so once the row was there (the
--              daily job adds it at 08:00 UTC), later balance changes that day
--              were refused and the snapshot kept the old total.
--
--              Viewers could add a snapshot, although they can't change any
--              balance. Adding one now takes the same access as changing one.
-- Date: 2026-12-28
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS "Users can insert net worth snapshots for their accounts" ON public.net_worth_snapshots;
DROP POLICY IF EXISTS "Owners and editors can add net worth snapshots" ON public.net_worth_snapshots;
CREATE POLICY "Owners and editors can add net worth snapshots" ON public.net_worth_snapshots
  FOR INSERT TO authenticated WITH CHECK (public.user_has_account_write_access(budget_account_id));

DROP POLICY IF EXISTS "Owners and editors can update net worth snapshots" ON public.net_worth_snapshots;
CREATE POLICY "Owners and editors can update net worth snapshots" ON public.net_worth_snapshots
  FOR UPDATE TO authenticated
  USING (public.user_has_account_write_access(budget_account_id))
  WITH CHECK (public.user_has_account_write_access(budget_account_id));

COMMIT;
