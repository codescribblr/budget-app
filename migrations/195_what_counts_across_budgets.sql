-- =====================================================
-- Migration: 195_what_counts_across_budgets.sql
-- Description: Net worth and the retirement forecast add up several budgets. Each person chooses
--              which ones count for them. Without a choice, budgets they own count and budgets
--              shared with them don't. Also keeps the pairs of accounts a person said aren't the
--              same account, so the warning about them stays away.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.budget_counting (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id bigint NOT NULL REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  -- NULL is no choice yet.
  net_worth boolean,
  retirement boolean,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, account_id)
);
CREATE INDEX budget_counting_account ON public.budget_counting(account_id);

ALTER TABLE public.budget_counting ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.budget_counting FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.budget_counting TO authenticated;
GRANT ALL ON public.budget_counting TO service_role;

-- A person's choices are theirs alone, even from the owner of a budget they share.
CREATE POLICY "People see their own choices" ON public.budget_counting
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "People choose for budgets they can open" ON public.budget_counting
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND public.user_has_account_access(account_id));
CREATE POLICY "People change their own choices" ON public.budget_counting
  FOR UPDATE TO authenticated USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND public.user_has_account_access(account_id));

-- Each one is "cash:10|cash:20", with the lower number first.
ALTER TABLE public.user_profiles ADD COLUMN different_accounts text[] NOT NULL DEFAULT '{}';

COMMIT;
