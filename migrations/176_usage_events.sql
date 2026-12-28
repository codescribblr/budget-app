-- =====================================================
-- Migration 176: How people use the app
-- =====================================================
-- Description: Records pages, taps, saves and what went wrong, in one general
--              shape that doesn't need to change when the app does. Never an
--              amount, a name or anything typed. Every word saved here is one
--              our own code wrote; the server checks that, and this checks it
--              again. The design is in docs/USAGE_TRACKING.md.
--
--              This is about a person, not a budget. They can read their own
--              rows. Nobody else in the budget can. Only the server writes.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Only named numbers and yes-or-no answers, like {"seconds": 40, "dark": true}.
-- New details can be added in the app without changing the database.
CREATE OR REPLACE FUNCTION public.only_numbers(p_details jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_details IS NULL OR (jsonb_typeof(p_details) = 'object' AND pg_column_size(p_details) < 600 AND NOT EXISTS (
    SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(p_details) = 'object' THEN p_details ELSE '{}' END) d
    WHERE d.key !~ '^[a-z_]{2,20}$' OR jsonb_typeof(d.value) NOT IN ('number', 'boolean')))
$$;

-- An address the way our code names it, like /new/budget/[id]. Never one with someone's id in it.
CREATE OR REPLACE FUNCTION public.only_our_address(p_address text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_address IS NULL OR (length(p_address) <= 160 AND p_address !~ '/\d+(/|$)|\d{5}'
    AND p_address ~ '^((GET|POST|PUT|PATCH|DELETE) )?(other|/[A-Za-z0-9_./\[\]-]*)$')
$$;

-- Words from a button or a heading. No money, long numbers or email addresses.
CREATE OR REPLACE FUNCTION public.only_our_words(p_words text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_words IS NULL OR (length(p_words) BETWEEN 1 AND 80 AND p_words !~ '[$€£¥@]|\d{4}|\d[.,]\d')
$$;

CREATE TABLE IF NOT EXISTS public.usage_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Not a foreign key on purpose. Checking one would lock the budget's row, and a
  -- money move needs that row.
  budget_account_id bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- One load of the app in one browser tab. Made up each time and never kept there.
  tab uuid NOT NULL,
  -- Which release they were using, so old rows can be read against how the app was then.
  version text NOT NULL CHECK (version ~ '^(?=.*[a-z])[a-z0-9][a-z0-9_-]{3,79}$'),
  device text NOT NULL CHECK (device IN ('phone', 'desktop')),
  event text NOT NULL CHECK (event ~ '^[a-z_]{2,30}$'),
  page text NOT NULL CHECK (public.only_our_address(page)),
  kind text CHECK (kind ~ '^[a-z]{2,20}$'),
  label text CHECK (public.only_our_words(label)),
  place text CHECK (public.only_our_words(place)),
  target text CHECK (public.only_our_address(target)),
  -- The internal number in the address, or in the one it went to.
  item_id bigint,
  details jsonb CHECK (public.only_numbers(details))
);
CREATE INDEX IF NOT EXISTS idx_usage_events_user ON public.usage_events(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_events_created ON public.usage_events(created_at);

ALTER TABLE public.usage_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.usage_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.usage_events TO authenticated;
GRANT ALL ON public.usage_events TO service_role;
DROP POLICY IF EXISTS "People see only their own use" ON public.usage_events;
CREATE POLICY "People see only their own use" ON public.usage_events
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

-- Which of these words this person's budgets also use as a name. Our own word
-- "Savings" is left out for someone with a "Savings" envelope, because we can't tell
-- which one they tapped.
CREATE OR REPLACE FUNCTION public.usage_names_among(p_user uuid, p_words text[])
RETURNS text[] LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  budgets bigint[];
BEGIN
  SELECT array_agg(b.id) INTO budgets FROM public.budget_accounts b
  WHERE b.owner_id = p_user OR EXISTS (SELECT 1 FROM public.account_users a WHERE a.account_id = b.id AND a.user_id = p_user);
  RETURN ARRAY(
    SELECT lower(n.name) FROM (
      SELECT name FROM public.budget_accounts WHERE id = ANY(budgets)
      UNION ALL SELECT name FROM public.categories WHERE account_id = ANY(budgets)
      UNION ALL SELECT name FROM public.accounts WHERE account_id = ANY(budgets)
      UNION ALL SELECT name FROM public.credit_cards WHERE account_id = ANY(budgets)
      UNION ALL SELECT name FROM public.loans WHERE account_id = ANY(budgets)
      UNION ALL SELECT name FROM public.goals WHERE account_id = ANY(budgets)
      UNION ALL SELECT name FROM public.tags WHERE account_id = ANY(budgets)
      UNION ALL SELECT name FROM public.non_cash_assets WHERE account_id = ANY(budgets)
      UNION ALL SELECT name FROM public.income_streams WHERE account_id = ANY(budgets)
      UNION ALL SELECT display_name FROM public.merchant_groups WHERE account_id = ANY(budgets)
      UNION ALL SELECT description FROM public.pending_checks WHERE account_id = ANY(budgets)
      UNION ALL SELECT description FROM public.transactions WHERE budget_account_id = ANY(budgets)
    ) n WHERE lower(n.name) = ANY(p_words));
END $$;

-- Saves what happened, in order.
CREATE OR REPLACE FUNCTION public.record_usage(p_user uuid, p_budget bigint, p_device text, p_tab uuid, p_version text, p_events jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  used text[];
  names text[] := '{}';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.budget_accounts b
    WHERE b.id = p_budget AND b.deleted_at IS NULL AND (b.owner_id = p_user OR EXISTS (
      SELECT 1 FROM public.account_users a WHERE a.account_id = b.id AND a.user_id = p_user AND a.status = 'active'))
  ) THEN
    RAISE EXCEPTION 'Not in this budget' USING ERRCODE = '42501';
  END IF;
  -- Far more than a busy day. It stops a broken page from filling the table.
  IF (SELECT count(*) FROM public.usage_events WHERE user_id = p_user AND created_at > now() - interval '1 day') >= 20000 THEN
    RETURN;
  END IF;
  SELECT array_agg(DISTINCT lower(w.word)) INTO used
  FROM jsonb_array_elements(p_events) e, LATERAL (VALUES (e.value->>'label'), (e.value->>'place')) w(word) WHERE w.word IS NOT NULL;
  IF used IS NOT NULL THEN names := public.usage_names_among(p_user, used); END IF;
  INSERT INTO public.usage_events (user_id, budget_account_id, created_at, tab, version, device, event, page, kind, label, place, target, item_id, details)
  SELECT p_user, p_budget, now() - make_interval(secs => least(86400, greatest(0, coalesce((e.value->>'ago')::numeric, 0) / 1000))::double precision),
    p_tab, p_version, p_device, e.value->>'event', e.value->>'page', e.value->>'kind',
    CASE WHEN lower(e.value->>'label') <> ALL(names) THEN e.value->>'label' END,
    CASE WHEN lower(e.value->>'place') <> ALL(names) THEN e.value->>'place' END,
    e.value->>'target', (e.value->>'item')::bigint, e.value->'details'
  FROM jsonb_array_elements(p_events) WITH ORDINALITY AS e(value, place)
  ORDER BY e.place;
END $$;

-- One person's envelopes, by how often they opened each one and how often the
-- budget bought from it. For that person only.
CREATE OR REPLACE FUNCTION public.usage_envelopes(p_user uuid, p_budget bigint, p_days integer)
RETURNS TABLE (category_id bigint, name text, looks bigint, last_looked timestamptz, purchases bigint)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH looked AS (
    SELECT u.item_id, count(*) AS looks, max(u.created_at) AS last_looked
    FROM public.usage_events u
    WHERE u.user_id = p_user AND u.budget_account_id = p_budget AND u.created_at > now() - make_interval(days => p_days)
      AND ((u.event = 'item_opened' AND u.kind IN ('envelope', 'category'))
        OR (u.event = 'page_opened' AND u.page IN ('/new/budget/[id]', '/categories/[id]')))
    GROUP BY 1
  ), bought AS (
    SELECT s.category_id, count(DISTINCT t.id) AS purchases
    FROM public.transactions t JOIN public.transaction_splits s ON s.transaction_id = t.id
    WHERE t.budget_account_id = p_budget AND t.transaction_type = 'expense' AND NOT t.is_historical
      -- Dates are stored as text like 2026-01-31, which sorts in date order.
      AND t.date::text > (current_date - p_days)::text
    GROUP BY 1
  )
  SELECT c.id, c.name, coalesce(l.looks, 0), l.last_looked, coalesce(b.purchases, 0)
  FROM public.categories c LEFT JOIN looked l ON l.item_id = c.id LEFT JOIN bought b ON b.category_id = c.id
  WHERE c.account_id = p_budget AND (l.looks > 0 OR b.purchases > 0)
  ORDER BY 3 DESC, 5 DESC, c.name
$$;

-- Everything on the admin page except its own-envelopes list. Totals only: no names,
-- emails or ids. A visit ends after 30 quiet minutes. p_without leaves one person out.
--
-- What a save is called and what counts as finishing something come from the app
-- (src/lib/usage/names.ts), so renaming or adding one doesn't need a new migration.
--   p_names  {"POST /api/goals": "edit_goal"}. An empty name leaves that save out.
--   p_flows  [{"key": "fund", "starts": ["page_opened /new/payday"], "ends": ["saved POST /api/allocations/batch"]}]
CREATE OR REPLACE FUNCTION public.usage_report(p_days integer, p_zone text, p_without uuid DEFAULT NULL, p_names jsonb DEFAULT '{}', p_flows jsonb DEFAULT '[]')
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH period AS MATERIALIZED (
    SELECT day AS first_day, day::timestamp AT TIME ZONE p_zone AS since
    FROM (SELECT (now() AT TIME ZONE p_zone)::date - (p_days - 1) AS day) d
  ), steps AS MATERIALIZED (
    SELECT e.*, count(*) FILTER (WHERE arrives) OVER (PARTITION BY user_id, device ORDER BY created_at, id) AS visit
    FROM (
      SELECT u.id, u.user_id, u.device, u.created_at, u.event, u.page, u.kind, u.label, u.place, u.target, u.item_id, u.details,
        concat_ws(' ', u.event, u.kind, coalesce(u.target, u.page)) AS mark,
        (u.created_at AT TIME ZONE p_zone)::date AS day,
        coalesce(u.created_at - lag(u.created_at) OVER w > interval '30 minutes', true) AS arrives
      FROM public.usage_events u
      WHERE u.created_at >= (SELECT since FROM period) AND u.user_id IS DISTINCT FROM p_without
      WINDOW w AS (PARTITION BY u.user_id, u.device ORDER BY u.created_at, u.id)
    ) e
  ), opened AS (
    SELECT user_id, page, row_number() OVER w AS place, coalesce(lead(page) OVER w, 'left') AS next_page
    FROM steps WHERE event = 'page_opened'
    WINDOW w AS (PARTITION BY user_id, device, visit ORDER BY created_at, id)
  ), visits AS (
    SELECT device, min(day) AS day,
      -- Both interfaces share the help and notification pages, so those count for neither.
      bool_or(page ~ '^/new(/|$)') AS modern, bool_or(page !~ '^/(new|help|notifications)(/|$)' AND page <> 'other') AS classic
    FROM steps GROUP BY user_id, device, visit
  ), stays AS (
    SELECT page, round(sum((details->>'seconds')::numeric) / 60) AS minutes FROM steps WHERE event = 'page_left' GROUP BY 1
  ), saves AS (
    SELECT *, created_at - lag(created_at) OVER (PARTITION BY user_id, feature ORDER BY created_at, id) AS since_last
    FROM (SELECT id, user_id, day, created_at, coalesce(p_names->>target, target) AS feature FROM steps WHERE event = 'saved') s
    WHERE feature <> ''
  ), used AS (
    -- Several saves within a few seconds are one use.
    SELECT feature, user_id, day FROM saves WHERE since_last IS NULL OR since_last > interval '3 seconds'
    UNION ALL
    SELECT CASE a.feature_type WHEN 'categorization' THEN 'ai_envelope_picks' ELSE 'assistant' END,
      a.user_id, (a.timestamp AT TIME ZONE p_zone)::date
    FROM public.ai_usage_tracking a
    WHERE a.feature_type IN ('chat', 'reports', 'categorization') AND a.timestamp >= (SELECT since FROM period)
      AND a.user_id IS DISTINCT FROM p_without
  ), taps AS (
    SELECT page, kind, label, place, count(*) AS times, count(DISTINCT user_id) AS people,
      row_number() OVER (PARTITION BY page ORDER BY count(*) DESC, label, place) AS rank
    FROM steps WHERE event = 'tapped' AND label IS NOT NULL GROUP BY 1, 2, 3, 4
  ), flows AS (
    SELECT f.key, bool_or(s.mark = ANY(f.starts)) AS started, bool_or(s.mark = ANY(f.ends)) AS finished
    FROM jsonb_to_recordset(p_flows) AS f(key text, starts text[], ends text[]) JOIN steps s ON s.mark = ANY(f.starts || f.ends)
    GROUP BY f.key, s.user_id, s.device, s.visit
  ), checkins AS (
    SELECT c.cadence, c.completed_at IS NOT NULL AS done,
      (SELECT i.key FROM jsonb_each_text(c.items) i ORDER BY i.value DESC, i.key LIMIT 1) AS last_step
    FROM public.budget_checkins c
    -- By the last step they did, because a month's check-in always starts on the 1st.
    -- Steps are saved as text like 2026-01-31T09:00:00.000Z, which sorts in time order.
    WHERE (SELECT max(i.value COLLATE "C") FROM jsonb_each_text(c.items) i)
        >= (SELECT to_char(since AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') FROM period)
      AND c.user_id IS DISTINCT FROM p_without
  ), looks AS (
    SELECT s.user_id, s.item_id, count(*) AS times, EXISTS (
      SELECT 1 FROM public.transaction_splits p JOIN public.transactions t ON t.id = p.transaction_id
      WHERE p.category_id = s.item_id AND t.transaction_type = 'expense' AND NOT t.is_historical
        AND t.date::text >= (SELECT first_day FROM period)::text) AS bought
    FROM steps s
    WHERE s.item_id IS NOT NULL AND ((s.event = 'item_opened' AND s.kind IN ('envelope', 'category'))
      OR (s.event = 'page_opened' AND s.page IN ('/new/budget/[id]', '/categories/[id]')))
    GROUP BY 1, 2
  )
  SELECT jsonb_build_object(
    'firstDay', (SELECT first_day FROM period),
    'started', (SELECT min(created_at) FROM public.usage_events),
    'people', (SELECT count(DISTINCT user_id) FROM steps),
    'cameBack', (SELECT count(*) FROM (SELECT 1 FROM steps GROUP BY user_id HAVING count(DISTINCT day) > 1) p),
    'activeDays', (SELECT count(DISTINCT (user_id, day)) FROM steps),
    'visits', (SELECT jsonb_build_object('all', count(*), 'phone', count(*) FILTER (WHERE device = 'phone'),
      'desktop', count(*) FILTER (WHERE device = 'desktop'), 'modern', count(*) FILTER (WHERE modern),
      'classic', count(*) FILTER (WHERE classic)) FROM visits),
    'days', (SELECT coalesce(jsonb_agg(d ORDER BY d.day), '[]') FROM (
      SELECT day, count(*) FILTER (WHERE device = 'phone') AS phone, count(*) FILTER (WHERE device = 'desktop') AS desktop
      FROM visits GROUP BY day) d),
    'pages', (SELECT coalesce(jsonb_agg(p ORDER BY p.opens DESC, p.page), '[]') FROM (
      SELECT o.page, count(*) AS opens, count(DISTINCT o.user_id) AS people, count(*) FILTER (WHERE o.place = 1) AS firsts,
        coalesce((SELECT minutes FROM stays WHERE stays.page = o.page), 0) AS minutes
      FROM opened o GROUP BY o.page) p),
    'next', (SELECT coalesce(jsonb_agg(n ORDER BY n.page, n.times DESC, n.next), '[]') FROM (
      SELECT page, next_page AS next, count(*) AS times FROM opened GROUP BY 1, 2) n),
    'taps', (SELECT coalesce(jsonb_agg(jsonb_build_object('page', page, 'kind', kind, 'label', label, 'place', place, 'times', times, 'people', people)
      ORDER BY page, rank), '[]') FROM taps WHERE rank <= 12),
    'features', (SELECT coalesce(jsonb_agg(f ORDER BY f.uses DESC, f.feature), '[]') FROM (
      SELECT feature, sum(uses) AS uses, count(*) AS people, count(*) FILTER (WHERE days > 1) AS "cameBack"
      FROM (SELECT feature, user_id, count(*) AS uses, count(DISTINCT day) AS days FROM used GROUP BY 1, 2) u
      GROUP BY feature) f),
    'trouble', (SELECT coalesce(jsonb_agg(t ORDER BY t.times DESC, t.page, t.target), '[]') FROM (
      SELECT page, coalesce(nullif(p_names->>target, ''), target) AS target, count(*) AS times, count(DISTINCT user_id) AS people, max(day) AS last
      FROM steps WHERE event IN ('failed', 'problem') GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2 LIMIT 15) t),
    'flows', (SELECT coalesce(jsonb_object_agg(key, counts), '{}') FROM (
      SELECT key, jsonb_build_array(count(*) FILTER (WHERE started), count(*) FILTER (WHERE started AND finished)) AS counts
      FROM flows GROUP BY key) f),
    'setups', (SELECT coalesce(jsonb_agg(s ORDER BY s.times DESC, s.step), '[]') FROM (
      SELECT status, CASE WHEN status = 'draft' THEN coalesce(step, 'start') END AS step, count(*) AS times
      FROM public.budget_setups WHERE created_at >= (SELECT since FROM period) AND user_id IS DISTINCT FROM p_without
      GROUP BY 1, 2) s),
    'checkins', (SELECT coalesce(jsonb_agg(c ORDER BY c.cadence, c.done DESC, c.times DESC), '[]') FROM (
      SELECT cadence, done, CASE WHEN NOT done THEN last_step END AS "lastStep", count(*) AS times
      FROM checkins GROUP BY 1, 2, 3) c),
    'envelopes', (SELECT jsonb_build_object('looks', coalesce(sum(times), 0), 'people', count(DISTINCT user_id),
      'opened', count(*), 'withoutBuying', coalesce(sum(times) FILTER (WHERE NOT bought), 0)) FROM looks)
  )
$$;

REVOKE ALL ON FUNCTION public.only_numbers(jsonb), public.only_our_address(text), public.only_our_words(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.only_numbers(jsonb), public.only_our_address(text), public.only_our_words(text) TO service_role;
REVOKE ALL ON FUNCTION public.record_usage(uuid, bigint, text, uuid, text, jsonb), public.usage_names_among(uuid, text[]),
  public.usage_envelopes(uuid, bigint, integer), public.usage_report(integer, text, uuid, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_usage(uuid, bigint, text, uuid, text, jsonb), public.usage_names_among(uuid, text[]),
  public.usage_envelopes(uuid, bigint, integer), public.usage_report(integer, text, uuid, jsonb, jsonb)
  TO service_role;

COMMIT;
