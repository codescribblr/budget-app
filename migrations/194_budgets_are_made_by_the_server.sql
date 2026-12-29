-- migration-phase: post-deploy
-- =====================================================
-- Migration: 194_budgets_are_made_by_the_server.sql
-- Description: Only create_budget makes a budget now, and only restore_budget brings one back,
--              so nobody can go past the limit by writing to the table. Runs after the switch,
--              because the release before this one still added budgets that way. Going back to
--              that release after this needs the insert policy from migration 043 again. Until
--              then it can't make a budget, except when somebody signs up.
-- =====================================================
BEGIN;

DROP POLICY IF EXISTS "Users can create their own budget accounts" ON public.budget_accounts;

DROP POLICY IF EXISTS "Owners can update their accounts" ON public.budget_accounts;
CREATE POLICY "Owners can update their accounts" ON public.budget_accounts
  FOR UPDATE USING (owner_id = auth.uid() AND deleted_at IS NULL) WITH CHECK (owner_id = auth.uid());

COMMIT;
