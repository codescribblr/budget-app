-- migration-phase: post-deploy
-- =====================================================
-- Migration: 194_budgets_are_made_by_the_server.sql
-- Description: Only create_budget makes a budget now, so nobody can go past the limit by
--              writing to the table. Runs after the switch, because the release before this
--              one still added budgets that way.
-- =====================================================
DROP POLICY IF EXISTS "Users can create their own budget accounts" ON public.budget_accounts;
