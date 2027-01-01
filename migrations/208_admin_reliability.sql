-- Migration 208: Failures and slow actions in the signed-in app.
-- Only totals and app-defined names leave this function. No messages, comments or item IDs.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.admin_reliability(
  p_start timestamptz, p_end timestamptz, p_previous timestamptz, p_include_admin boolean
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH admins AS MATERIALIZED (
    SELECT user_id FROM public.user_profiles WHERE is_admin AND NOT coalesce(p_include_admin, false)
  ), observed AS (
    SELECT u.id, u.user_id, u.created_at, u.created_at >= p_start AS recent, u.event, u.page, u.device,
      CASE WHEN u.version ~ '^r-([0-9]+-[0-9]+-[a-f0-9]{12}|[a-f0-9]{12}-[0-9]+-[a-f0-9]{8})$'
        THEN u.version ELSE 'unknown' END AS release,
      CASE WHEN u.event <> 'problem' THEN u.target END AS target,
      CASE WHEN u.event = 'problem' AND u.kind IN ('typeerror','rangeerror','referenceerror','syntaxerror','urierror','chunkloaderror')
        THEN u.kind END AS kind,
      CASE WHEN u.event = 'failed' THEN (u.details->>'status')::int END AS status,
      CASE WHEN u.event = 'saved' THEN (u.details->>'took')::int END AS ms
    FROM public.usage_events u
    WHERE u.created_at >= p_previous AND u.created_at < p_end AND u.event IN ('saved','failed','problem')
      AND NOT EXISTS (SELECT 1 FROM admins a WHERE a.user_id = u.user_id)
  ), events AS MATERIALIZED (
    -- The browser reports a successful request only for these four methods.
    SELECT *, target ~ '^(POST|PUT|PATCH|DELETE) ' AS writing,
      CASE WHEN event = 'saved' THEN NULL
           WHEN event = 'problem' THEN 'js'
           WHEN status = 0 THEN 'network'
           WHEN status BETWEEN 400 AND 499 THEN 'client'
           WHEN status BETWEEN 500 AND 599 THEN 'server'
           ELSE 'other' END AS category
    FROM observed
  ), feedback AS (
    SELECT created_at >= p_start AS recent, kind FROM public.interface_feedback f
    WHERE created_at >= p_previous AND created_at < p_end
      AND NOT EXISTS (SELECT 1 FROM admins a WHERE a.user_id = f.user_id)
    UNION ALL
    SELECT created_at >= p_start, CASE WHEN was_helpful THEN 'helpful' ELSE 'unhelpful' END
    FROM public.help_article_feedback f
    WHERE created_at >= p_previous AND created_at < p_end
      AND NOT EXISTS (SELECT 1 FROM admins a WHERE a.user_id = f.user_id)
  ), periods AS (
    -- Build both summaries even if the whole period is empty.
    SELECT p.name, to_jsonb(t) || jsonb_build_object('feedback', to_jsonb(f)) AS summary
    FROM (VALUES ('current', true), ('previous', false)) AS p(name, recent)
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE writing) AS writes,
        count(*) FILTER (WHERE writing AND event = 'failed') AS "failedWrites",
        count(*) FILTER (WHERE target LIKE 'GET %' AND event = 'failed') AS "failedLoads",
        count(DISTINCT user_id) FILTER (WHERE category IS NOT NULL) AS "affectedPeople",
        count(*) FILTER (WHERE category = 'js') AS js,
        count(*) FILTER (WHERE category = 'network') AS network,
        count(*) FILTER (WHERE category = 'client') AS client,
        count(*) FILTER (WHERE category = 'server') AS server,
        count(*) FILTER (WHERE category = 'other') AS other,
        count(*) FILTER (WHERE writing AND ms >= 2000) AS "slowWrites",
        count(*) FILTER (WHERE writing AND ms IS NOT NULL) AS "timedWrites"
      FROM events e WHERE e.recent = p.recent
    ) t
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE kind = 'problem') AS problem,
        count(*) FILTER (WHERE kind = 'missing') AS missing,
        count(*) FILTER (WHERE kind = 'suggestion') AS suggestion,
        count(*) FILTER (WHERE kind = 'positive') AS positive,
        count(*) FILTER (WHERE kind = 'helpful') AS helpful,
        count(*) FILTER (WHERE kind = 'unhelpful') AS unhelpful
      FROM feedback r WHERE r.recent = p.recent
    ) f
  ), issues AS (
    SELECT page, target, category, kind, status, count(*) FILTER (WHERE recent) AS count,
      count(*) FILTER (WHERE NOT recent) AS "previousCount",
      count(DISTINCT user_id) FILTER (WHERE recent) AS people,
      count(*) FILTER (WHERE recent AND device = 'phone') AS phone,
      max(created_at) AS "lastSeen", (array_agg(release ORDER BY created_at DESC, id DESC))[1] AS "lastRelease"
    FROM events WHERE category IS NOT NULL GROUP BY page, target, category, kind, status
    HAVING bool_or(recent)
    ORDER BY people DESC, count DESC, "lastSeen" DESC, page, target, status, kind LIMIT 12
  ), breakdown AS (
    SELECT device, release, count(*) FILTER (WHERE writing) AS writes,
      count(*) FILTER (WHERE writing AND event = 'failed') AS "failedWrites",
      count(*) FILTER (WHERE category IS NOT NULL) AS issues,
      count(DISTINCT user_id) FILTER (WHERE category IS NOT NULL) AS people,
      max(created_at) AS "lastSeen"
    FROM events WHERE recent GROUP BY GROUPING SETS ((device), (release))
  ), slow AS (
    SELECT target, count(*) AS timed, count(*) FILTER (WHERE ms >= 2000) AS slow,
      count(DISTINCT user_id) FILTER (WHERE ms >= 2000) AS people,
      percentile_disc(0.90) WITHIN GROUP (ORDER BY ms) AS "p90Ms"
    FROM events WHERE recent AND writing AND ms IS NOT NULL GROUP BY target
    HAVING max(ms) >= 2000 ORDER BY people DESC, slow DESC, target LIMIT 8
  )
  SELECT (SELECT jsonb_object_agg(name, summary) FROM periods) || jsonb_build_object(
    'issues', (SELECT coalesce(jsonb_agg(i ORDER BY people DESC, count DESC, "lastSeen" DESC, page, target, status, kind), '[]') FROM issues i),
    'devices', (SELECT coalesce(jsonb_agg(to_jsonb(b) - 'release' ORDER BY device), '[]') FROM breakdown b WHERE device IS NOT NULL),
    'releases', (SELECT coalesce(jsonb_agg(to_jsonb(b) - 'device' ORDER BY "lastSeen" DESC, release), '[]')
      FROM (SELECT * FROM breakdown WHERE release IS NOT NULL ORDER BY "lastSeen" DESC, release LIMIT 6) b),
    'slowActions', (SELECT coalesce(jsonb_agg(s ORDER BY people DESC, slow DESC, target), '[]') FROM slow s)
  )
$$;

REVOKE ALL ON FUNCTION public.admin_reliability(timestamptz, timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reliability(timestamptz, timestamptz, timestamptz, boolean) TO service_role;
COMMIT;
