-- =====================================================
-- Migration 174: Only a budget's own people can change it
-- =====================================================
-- Description: Early versions decided access by who created a row. Those rules
--              were never removed from some tables, so they still count next to
--              the budget rules. This removes them where a budget rule exists,
--              and adds a budget check to tables that only had a personal one.
--
--              The question is always "does this person belong to this budget?",
--              never "is this their only budget?". One person can belong to
--              several, and nothing here forbids a row in one budget from
--              pointing at another. A future link between budgets can build on
--              the same two functions.
--
--              Notifications are left alone: they belong to a person, who can
--              still read and clear them after leaving a budget.
-- Date: 2026-12-26
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $rules$
DECLARE
  target text;
  action text;
  rule record;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'categories', 'category_monthly_funding', 'csv_import_templates', 'goals',
    'imported_transactions', 'loans', 'transactions'
  ] LOOP
    -- Never remove a personal rule unless a budget rule is there to take over.
    FOREACH action IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = target AND permissive = 'PERMISSIVE'
          AND cmd IN (action, 'ALL')
          AND coalesce(qual, with_check) LIKE '%user_has_account_%access(%account_id)%'
      ) THEN
        RAISE EXCEPTION 'public.% has no budget rule for %', target, action;
      END IF;
    END LOOP;

    -- Matched by what the rule says, because its name differs between databases.
    FOR rule IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = target AND permissive = 'PERMISSIVE'
        AND coalesce(qual, with_check) IN ('(auth.uid() = user_id)', '(user_id = auth.uid())')
        AND coalesce(with_check, qual) IN ('(auth.uid() = user_id)', '(user_id = auth.uid())')
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', rule.policyname, target);
    END LOOP;
  END LOOP;
END
$rules$;

-- These rows are personal, but they are filed under a budget. A restrictive rule
-- is checked as well as the personal one. Viewers may still save their own.
DROP POLICY IF EXISTS "Must belong to the budget to add" ON public.ai_insights_cache;
CREATE POLICY "Must belong to the budget to add" ON public.ai_insights_cache
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.user_has_account_access(account_id));

DROP POLICY IF EXISTS "Must belong to the budget to add" ON public.merchant_recommendations;
CREATE POLICY "Must belong to the budget to add" ON public.merchant_recommendations
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.user_has_account_access(account_id));

DROP POLICY IF EXISTS "Must belong to the budget to add" ON public.recurring_user_feedback;
CREATE POLICY "Must belong to the budget to add" ON public.recurring_user_feedback
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.user_has_account_access(budget_account_id));

DROP POLICY IF EXISTS "Must belong to the budget to change" ON public.recurring_user_feedback;
CREATE POLICY "Must belong to the budget to change" ON public.recurring_user_feedback
  AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.user_has_account_access(budget_account_id));

DROP POLICY IF EXISTS "Must belong to the budget to change" ON public.recurring_missed_occurrences;
CREATE POLICY "Must belong to the budget to change" ON public.recurring_missed_occurrences
  AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.user_has_account_access(budget_account_id));

-- Accepting an invitation runs on the server, which copies the invited role, so
-- this older rule is unused.
DROP POLICY IF EXISTS "Users can accept invitations" ON public.account_users;

COMMIT;
