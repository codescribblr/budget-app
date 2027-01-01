-- Migration 210: Search every login before paging and count setup and AI use accurately.
-- No activity from other members of a shared budget is attributed to this login.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS budget_setups_completed_by ON public.budget_setups(user_id)
  WHERE status = 'complete' AND completed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.admin_setup_completed(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.budget_setups
                 WHERE user_id = p_user AND status = 'complete' AND completed_at IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.settings
                 WHERE user_id = p_user AND key = 'budget_wizard_completed'
                   AND lower(btrim(value)) NOT IN ('', 'false'))
$$;

-- Keep the result small regardless of how many requests the person has made.
CREATE OR REPLACE FUNCTION public.admin_user_summary(p_user uuid, p_since timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH requests AS (
    SELECT feature_type, count(*) AS total, count(*) FILTER (WHERE timestamp >= p_since) AS today
    FROM public.ai_usage_tracking WHERE user_id = p_user GROUP BY feature_type
  )
  SELECT jsonb_build_object(
    'wizardCompleted', public.admin_setup_completed(p_user),
    'today', coalesce(jsonb_object_agg(feature_type, today), '{}'),
    'allTime', coalesce(jsonb_object_agg(feature_type, total), '{}'),
    'totalRequests', coalesce(sum(total), 0)
  ) FROM requests
$$;

-- Auth records are visible only inside the service-only directory function.
-- strpos treats %, _, quotes, and backslashes literally. User input never becomes SQL.
CREATE OR REPLACE FUNCTION public.admin_user_directory(
  p_search text, p_filter text, p_include_admin boolean, p_page integer, p_per_page integer
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH candidates AS (
    SELECT u.id, u.email, u.created_at AS "createdAt", u.email_confirmed_at IS NOT NULL AS verified,
      u.last_sign_in_at AS "lastSignInAt", coalesce(p.is_admin, false) AS "isAdmin",
      s.status AS "subscriptionStatus", s.trial_end AS "trialEnd", s.current_period_end AS "subscriptionEnd",
      coalesce(s.tier = 'premium' AND s.status IN ('active','trialing'), false) AS "isPremium",
      coalesce(s.tier = 'premium' AND s.status = 'trialing', false) AS "isTrialing",
      s.stripe_subscription_id IS NOT NULL AND s.tier = 'premium' AND s.status = 'active' AS subscribed,
      s.stripe_subscription_id IS NOT NULL AND s.status IN ('past_due','unpaid') AS delinquent,
      coalesce(s.cancel_at_period_end, false) AS "cancelAtPeriodEnd"
    FROM auth.users u
    LEFT JOIN public.user_profiles p ON p.user_id = u.id
    LEFT JOIN public.user_subscriptions s ON s.user_id = u.id
    WHERE u.deleted_at IS NULL AND (p_include_admin OR NOT coalesce(p.is_admin, false))
      AND (p_search = '' OR strpos(lower(u.email), lower(p_search)) > 0 OR strpos(u.id::text, lower(p_search)) > 0)
  ), matches AS MATERIALIZED (
    SELECT * FROM candidates
    WHERE CASE p_filter
      WHEN 'all' THEN true
      WHEN 'subscribed' THEN subscribed
      WHEN 'trial' THEN "isTrialing"
      WHEN 'delinquent' THEN delinquent
      WHEN 'ending' THEN subscribed AND "cancelAtPeriodEnd"
      WHEN 'unverified' THEN NOT verified
      ELSE false END
  ), slice AS (
    SELECT * FROM matches ORDER BY "createdAt" DESC, id
    LIMIT least(greatest(p_per_page, 1), 100)
    OFFSET greatest(p_page::bigint - 1, 0) * least(greatest(p_per_page, 1), 100)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM matches),
    'users', coalesce((SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object(
      'wizardCompleted', public.admin_setup_completed(s.id)) ORDER BY "createdAt" DESC, id) FROM slice s), '[]')
  )
$$;

REVOKE ALL ON FUNCTION public.admin_setup_completed(uuid), public.admin_user_summary(uuid, timestamptz),
  public.admin_user_directory(text, text, boolean, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_setup_completed(uuid), public.admin_user_summary(uuid, timestamptz),
  public.admin_user_directory(text, text, boolean, integer, integer) TO service_role;
COMMIT;
