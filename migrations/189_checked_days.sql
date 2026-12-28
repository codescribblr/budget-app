-- =====================================================
-- Migration: 189_checked_days.sql
-- Description: Which days of transactions agents have checked for each account.
--              get_accounts_to_check uses it to find days nobody looked at.
-- =====================================================
BEGIN;

-- Days in a row, or that overlap, come back as one range.
CREATE OR REPLACE FUNCTION public.checked_days(p_budget bigint)
RETURNS TABLE (kind text, record_id bigint, covers_from date, covers_to date)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT account.kind, account.record_id, lower(days), upper(days) - 1
  FROM (
    SELECT c.kind, c.record_id, range_agg(daterange(c.covers_from, c.covers_to, '[]')) AS checked
    FROM public.account_checks c
    WHERE c.budget_account_id = p_budget AND c.topic = 'transactions' AND c.result = 'verified'
    GROUP BY c.kind, c.record_id
  ) account, unnest(account.checked) AS days
  ORDER BY 1, 2, 3 DESC
$$;
REVOKE ALL ON FUNCTION public.checked_days(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.checked_days(bigint) TO service_role;

COMMIT;
