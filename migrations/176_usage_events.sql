-- =====================================================
-- Migration 176: Which pages and tools people use
-- =====================================================
-- Description: Records that a page was opened, an envelope was opened, or a
--              tool was used. Never an amount, a name or anything typed: there
--              is no column to put one in. The design is in
--              docs/USAGE_TRACKING.md, and the list of pages and tools is in
--              src/lib/usage/names.ts.
--
--              This is about a person, not a budget. They can read their own
--              rows. Nobody else in the budget can. Only the server writes.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.usage_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- This and category_id aren't foreign keys on purpose. Checking one would lock the
  -- budget or envelope row, and a money move needs those rows. The daily cleanup
  -- removes what's left when a budget or an envelope is deleted.
  budget_account_id bigint NOT NULL,
  event text NOT NULL CHECK (event IN ('page_opened', 'envelope_opened', 'feature_used')),
  -- The server only accepts names on its list. This also refuses digits, spaces
  -- and capitals, so an amount or a sentence can't be saved here by mistake.
  page text NOT NULL CHECK (page ~ '^[a-z_]{2,30}$'),
  feature text CHECK (feature ~ '^[a-z_]{2,30}$'),
  category_id bigint,
  device text NOT NULL CHECK (device IN ('phone', 'desktop')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((event = 'feature_used') = (feature IS NOT NULL)),
  CHECK ((event = 'envelope_opened') = (category_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_usage_events_user ON public.usage_events(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_events_created ON public.usage_events(created_at);

-- One row for each person who has picked on or off. No row means the usual setting.
CREATE TABLE IF NOT EXISTS public.usage_choices (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  is_on boolean NOT NULL,
  chosen_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_choices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.usage_events, public.usage_choices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.usage_events, public.usage_choices TO authenticated;
GRANT ALL ON public.usage_events, public.usage_choices TO service_role;

DROP POLICY IF EXISTS "People see only their own use" ON public.usage_events;
CREATE POLICY "People see only their own use" ON public.usage_events
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "People see only their own choice" ON public.usage_choices;
CREATE POLICY "People see only their own choice" ON public.usage_choices
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

-- Whether to record someone. The "true" is what happens before they pick.
CREATE OR REPLACE FUNCTION public.usage_is_on(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce((SELECT is_on FROM public.usage_choices WHERE user_id = p_user), true)
$$;

-- Turning it off also deletes what was recorded.
CREATE OR REPLACE FUNCTION public.set_usage_choice(p_user uuid, p_on boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Waits for a save in progress, so nothing lands after the delete.
  PERFORM pg_advisory_xact_lock(hashtextextended('usage:' || p_user, 0));
  INSERT INTO public.usage_choices (user_id, is_on) VALUES (p_user, p_on)
  ON CONFLICT (user_id) DO UPDATE SET is_on = excluded.is_on, chosen_at = now();
  IF NOT p_on THEN DELETE FROM public.usage_events WHERE user_id = p_user; END IF;
  RETURN p_on;
END $$;

-- Saves a few events, in order. Returns false when this person turned it off, so
-- the page stops sending. An envelope from another budget is left out.
CREATE OR REPLACE FUNCTION public.record_usage(p_user uuid, p_budget bigint, p_device text, p_events jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('usage:' || p_user, 0));
  IF NOT public.usage_is_on(p_user) THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.budget_accounts b
    WHERE b.id = p_budget AND b.deleted_at IS NULL AND (b.owner_id = p_user OR EXISTS (
      SELECT 1 FROM public.account_users a WHERE a.account_id = b.id AND a.user_id = p_user AND a.status = 'active'))
  ) THEN
    RAISE EXCEPTION 'Not in this budget' USING ERRCODE = '42501';
  END IF;
  -- Far more than a busy day. It stops a broken page from filling the table.
  IF (SELECT count(*) FROM public.usage_events WHERE user_id = p_user AND created_at > now() - interval '1 day') >= 3000 THEN
    RETURN true;
  END IF;
  INSERT INTO public.usage_events (user_id, budget_account_id, event, page, feature, category_id, device)
  SELECT p_user, p_budget, e.value->>'event', e.value->>'page', e.value->>'feature', c.id, p_device
  FROM jsonb_array_elements(p_events) WITH ORDINALITY AS e(value, place)
  LEFT JOIN public.categories c ON c.id = (e.value->>'envelope')::bigint AND c.account_id = p_budget
  WHERE e.value->>'envelope' IS NULL OR c.id IS NOT NULL
  ORDER BY e.place;
  RETURN true;
END $$;

-- Run daily. Thirteen months lets us compare a month with the same one last year.
CREATE OR REPLACE FUNCTION public.clean_usage_events()
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  gone integer;
BEGIN
  DELETE FROM public.usage_events u
  WHERE u.created_at < now() - interval '13 months'
    OR NOT EXISTS (SELECT 1 FROM public.budget_accounts b WHERE b.id = u.budget_account_id AND b.deleted_at IS NULL)
    OR (u.category_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.id = u.category_id));
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

-- One person's envelopes, by how often they opened each one and how often the
-- budget bought from it. For that person only.
CREATE OR REPLACE FUNCTION public.usage_envelopes(p_user uuid, p_budget bigint, p_days integer)
RETURNS TABLE (category_id bigint, name text, looks bigint, last_looked timestamptz, purchases bigint)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH looked AS (
    SELECT u.category_id, count(*) AS looks, max(u.created_at) AS last_looked
    FROM public.usage_events u
    WHERE u.user_id = p_user AND u.budget_account_id = p_budget AND u.event = 'envelope_opened'
      AND u.created_at > now() - make_interval(days => p_days)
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
  FROM public.categories c LEFT JOIN looked l ON l.category_id = c.id LEFT JOIN bought b ON b.category_id = c.id
  WHERE c.account_id = p_budget AND (l.looks > 0 OR b.purchases > 0)
  ORDER BY 3 DESC, 5 DESC, c.name
$$;

-- Everything on the admin page except its own-envelopes list. Totals only: no
-- names, emails or ids. A visit ends after 30 quiet minutes. p_without leaves
-- one person out. Someone who turned this off is left out of every number,
-- including the ones read from records the app keeps anyway.
CREATE OR REPLACE FUNCTION public.usage_report(p_days integer, p_zone text, p_without uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH period AS MATERIALIZED (
    SELECT day AS first_day, day::timestamp AT TIME ZONE p_zone AS since
    FROM (SELECT (now() AT TIME ZONE p_zone)::date - (p_days - 1) AS day) d
  ), steps AS MATERIALIZED (
    SELECT e.*, count(*) FILTER (WHERE arrives) OVER (PARTITION BY user_id, device ORDER BY created_at, id) AS visit
    FROM (
      SELECT u.*, (u.created_at AT TIME ZONE p_zone)::date AS day,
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
      bool_or(page = 'classic') AS classic, bool_or(page NOT IN ('classic', 'help', 'notifications')) AS modern,
      bool_or(page = 'payday') AS fund_opened, bool_or(feature = 'fund_envelopes') AS fund_done,
      bool_or(feature = 'choose_import_file') AS import_opened, bool_or(feature = 'save_import') AS import_done,
      bool_or(page = 'import_review') AS review_opened, bool_or(feature = 'approve_import') AS review_done
    FROM steps GROUP BY user_id, device, visit
  ), used AS (
    SELECT feature, user_id, day FROM steps WHERE event = 'feature_used'
    UNION ALL
    SELECT CASE a.feature_type WHEN 'categorization' THEN 'ai_envelope_picks' ELSE 'assistant' END,
      a.user_id, (a.timestamp AT TIME ZONE p_zone)::date
    FROM public.ai_usage_tracking a
    WHERE a.feature_type IN ('chat', 'reports', 'categorization') AND a.timestamp >= (SELECT since FROM period)
      AND a.user_id IS DISTINCT FROM p_without AND public.usage_is_on(a.user_id)
  ), checkins AS (
    SELECT c.cadence, c.completed_at IS NOT NULL AS done,
      (SELECT i.key FROM jsonb_each_text(c.items) i ORDER BY i.value DESC, i.key LIMIT 1) AS last_step
    FROM public.budget_checkins c
    -- By the last step they did, because a month's check-in always starts on the 1st.
    -- Steps are saved as text like 2026-01-31T09:00:00.000Z, which sorts in time order.
    WHERE (SELECT max(i.value COLLATE "C") FROM jsonb_each_text(c.items) i)
        >= (SELECT to_char(since AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') FROM period)
      AND c.user_id IS DISTINCT FROM p_without AND public.usage_is_on(c.user_id)
  ), looks AS (
    SELECT s.user_id, s.category_id, count(*) AS times, EXISTS (
      SELECT 1 FROM public.transaction_splits p JOIN public.transactions t ON t.id = p.transaction_id
      WHERE p.category_id = s.category_id AND t.transaction_type = 'expense' AND NOT t.is_historical
        AND t.date::text >= (SELECT first_day FROM period)::text) AS bought
    FROM steps s WHERE s.event = 'envelope_opened' GROUP BY 1, 2
  )
  SELECT jsonb_build_object(
    'firstDay', (SELECT first_day FROM period),
    'started', (SELECT min(created_at) FROM public.usage_events),
    'turnedOff', (SELECT count(*) FROM public.usage_choices WHERE NOT is_on),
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
      SELECT page, count(*) AS opens, count(DISTINCT user_id) AS people, count(*) FILTER (WHERE place = 1) AS firsts
      FROM opened GROUP BY page) p),
    'next', (SELECT coalesce(jsonb_agg(n ORDER BY n.page, n.times DESC, n.next), '[]') FROM (
      SELECT page, next_page AS next, count(*) AS times FROM opened GROUP BY 1, 2) n),
    'features', (SELECT coalesce(jsonb_agg(f ORDER BY f.uses DESC, f.feature), '[]') FROM (
      SELECT feature, sum(uses) AS uses, count(*) AS people, count(*) FILTER (WHERE days > 1) AS "cameBack"
      FROM (SELECT feature, user_id, count(*) AS uses, count(DISTINCT day) AS days FROM used GROUP BY 1, 2) u
      GROUP BY feature) f),
    'flows', (SELECT jsonb_build_object(
      'fund', jsonb_build_array(count(*) FILTER (WHERE fund_opened), count(*) FILTER (WHERE fund_opened AND fund_done)),
      'import', jsonb_build_array(count(*) FILTER (WHERE import_opened), count(*) FILTER (WHERE import_opened AND import_done)),
      'review', jsonb_build_array(count(*) FILTER (WHERE review_opened), count(*) FILTER (WHERE review_opened AND review_done)))
      FROM visits),
    'setups', (SELECT coalesce(jsonb_agg(s ORDER BY s.times DESC, s.step), '[]') FROM (
      SELECT status, CASE WHEN status = 'draft' THEN coalesce(step, 'start') END AS step, count(*) AS times
      FROM public.budget_setups WHERE created_at >= (SELECT since FROM period)
        AND user_id IS DISTINCT FROM p_without AND public.usage_is_on(user_id)
      GROUP BY 1, 2) s),
    'checkins', (SELECT coalesce(jsonb_agg(c ORDER BY c.cadence, c.done DESC, c.times DESC), '[]') FROM (
      SELECT cadence, done, CASE WHEN NOT done THEN last_step END AS "lastStep", count(*) AS times
      FROM checkins GROUP BY 1, 2, 3) c),
    'envelopes', (SELECT jsonb_build_object('looks', coalesce(sum(times), 0), 'people', count(DISTINCT user_id),
      'opened', count(*), 'withoutBuying', coalesce(sum(times) FILTER (WHERE NOT bought), 0)) FROM looks)
  )
$$;

REVOKE ALL ON FUNCTION public.usage_is_on(uuid), public.set_usage_choice(uuid, boolean),
  public.record_usage(uuid, bigint, text, jsonb), public.clean_usage_events(),
  public.usage_envelopes(uuid, bigint, integer), public.usage_report(integer, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_is_on(uuid), public.set_usage_choice(uuid, boolean),
  public.record_usage(uuid, bigint, text, jsonb), public.clean_usage_events(),
  public.usage_envelopes(uuid, bigint, integer), public.usage_report(integer, text, uuid)
  TO service_role;

COMMIT;
