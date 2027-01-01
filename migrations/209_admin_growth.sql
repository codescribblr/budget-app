-- Counts at the person level. Neither people nor budget identifiers leave this report.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.admin_measurement (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  started_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.admin_measurement(singleton) VALUES(true) ON CONFLICT DO NOTHING;
ALTER TABLE public.admin_measurement ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_measurement FROM PUBLIC, anon, authenticated;

-- A Stripe subscription snapshot is not a payment ledger. Follow actual state
-- transitions from here on, ignoring duplicate webhook writes and internal grants.
CREATE TABLE IF NOT EXISTS public.admin_plan_changes (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  change text NOT NULL CHECK (change IN ('activated','ended','trial','payment_issue'))
);
CREATE INDEX IF NOT EXISTS admin_plan_changes_at ON public.admin_plan_changes(changed_at);
ALTER TABLE public.admin_plan_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_plan_changes FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.track_admin_plan_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE was_active boolean := false; is_active boolean; prior_status text;
BEGIN
  IF NEW.user_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.user_id = NEW.user_id AND OLD.stripe_subscription_id IS NOT NULL THEN
    was_active := OLD.tier='premium' AND OLD.status='active';
    prior_status := OLD.status;
  END IF;
  is_active := NEW.tier='premium' AND NEW.status='active' AND NEW.stripe_subscription_id IS NOT NULL;
  IF was_active IS DISTINCT FROM is_active THEN
    INSERT INTO public.admin_plan_changes(user_id,change) VALUES(NEW.user_id, CASE WHEN is_active THEN 'activated' ELSE 'ended' END);
  END IF;
  IF NEW.stripe_subscription_id IS NOT NULL AND NEW.status IS DISTINCT FROM prior_status
    AND NEW.status IN ('trialing','past_due','unpaid')
    AND NOT (NEW.status IN ('past_due','unpaid') AND coalesce(prior_status,'') IN ('past_due','unpaid')) THEN
    INSERT INTO public.admin_plan_changes(user_id,change) VALUES(NEW.user_id, CASE WHEN NEW.status='trialing' THEN 'trial' ELSE 'payment_issue' END);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.track_admin_plan_changes() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS admin_plan_change ON public.user_subscriptions;
CREATE TRIGGER admin_plan_change AFTER INSERT OR UPDATE OF status,tier,stripe_subscription_id ON public.user_subscriptions
FOR EACH ROW EXECUTE FUNCTION public.track_admin_plan_changes();

CREATE OR REPLACE FUNCTION public.admin_growth(
  p_start timestamptz, p_end timestamptz, p_previous timestamptz, p_include_admin boolean,
  p_names jsonb, p_reader uuid
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
WITH bounds AS (
  SELECT min(created_at) AS usage_start FROM public.usage_events
), members AS MATERIALIZED (
  SELECT u.id, u.created_at AS joined, u.email_confirmed_at AS verified,
    CASE WHEN u.raw_user_meta_data->>'signup_source'='invite' THEN 'Invitation'
         WHEN u.raw_app_meta_data->>'provider'='google' THEN 'Google'
         WHEN u.raw_app_meta_data->>'provider'='email' THEN 'Email' ELSE 'Other' END AS method,
    s.status, s.tier, s.cancel_at_period_end AS canceling, s.trial_end,
    s.stripe_subscription_id IS NOT NULL AS stripe,
    s.tier='premium' AND s.status='active' AND s.stripe_subscription_id IS NOT NULL AS subscribed,
    CASE WHEN s.billing_currency ~ '^[A-Za-z]{3}$' AND s.billing_amount>=0 AND s.billing_interval IN ('month','year')
      THEN upper(s.billing_currency) END AS currency,
    CASE s.billing_interval WHEN 'year' THEN s.billing_amount/12 WHEN 'month' THEN s.billing_amount END AS monthly,
    s.billing_interval
  FROM auth.users u
  LEFT JOIN public.user_profiles p ON p.user_id=u.id
  LEFT JOIN public.user_subscriptions s ON s.user_id=u.id
  WHERE u.deleted_at IS NULL AND (p_include_admin OR NOT coalesce(p.is_admin,false))
), events AS MATERIALIZED (
  SELECT e.user_id, e.created_at AS at_time, e.created_at::date AS day, e.created_at>=p_start AS recent,
    e.page,e.device,e.event,m.joined,
    CASE WHEN e.event='saved' THEN nullif(p_names->>e.target,'') END AS tool
  FROM public.usage_events e JOIN members m ON m.id=e.user_id
  WHERE e.created_at>=p_previous AND e.created_at<p_end
    AND e.event IN ('page_opened','page_returned','field_used','tapped','saved')
), activity AS MATERIALIZED (
  SELECT user_id,recent,
    count(DISTINCT day) FILTER (WHERE event<>'saved' OR tool IS NOT NULL) AS active_days,
    count(tool) AS saves, count(*) FILTER (WHERE event='page_opened') AS opens,
    bool_or(device='phone' AND event='page_opened') AS phone,
    bool_or(device='desktop' AND event='page_opened') AS desktop
  FROM events GROUP BY user_id,recent
), returns AS (
  SELECT user_id, bool_or(at_time>=joined+interval '7 days' AND at_time<joined+interval '14 days') AS week_two,
    bool_or(at_time>=joined+interval '30 days' AND at_time<joined+interval '60 days') AS month_two
  FROM events WHERE joined>=p_start AND (event<>'saved' OR tool IS NOT NULL) GROUP BY user_id
), newcomers AS MATERIALIZED (
  SELECT m.*, m.joined>=p_start AS recent,
    EXISTS(SELECT 1 FROM public.budget_setups b WHERE b.user_id=m.id AND b.status='complete' AND b.completed_at<p_end)
    OR EXISTS(SELECT 1 FROM public.settings s WHERE s.user_id=m.id AND s.key='budget_wizard_completed'
      AND lower(btrim(s.value)) NOT IN ('','false') AND s.created_at<p_end) AS completed,
    coalesce(a.saves,0)>0 AS saved,
    m.joined>=bounds.usage_start AND m.joined+interval '14 days'<=p_end AS eligible14,
    m.joined>=bounds.usage_start AND m.joined+interval '60 days'<=p_end AS eligible60,
    r.week_two, r.month_two
  FROM members m CROSS JOIN bounds LEFT JOIN activity a ON a.user_id=m.id AND a.recent=(m.joined>=p_start)
  LEFT JOIN returns r ON r.user_id=m.id
  WHERE m.joined>=p_previous AND m.joined<p_end
), periods AS (
  SELECT recent, jsonb_build_object(
    'signups',(SELECT count(*) FROM newcomers n WHERE n.recent=w.recent),
    'active',count(*) FILTER (WHERE active_days>0),
    'repeat',count(*) FILTER (WHERE active_days>1),
    'contributors',count(*) FILTER (WHERE saves>0),
    'opens',coalesce(sum(opens),0),
    'phone',count(*) FILTER (WHERE phone), 'desktop',count(*) FILTER (WHERE desktop)
  ) AS totals
  FROM (VALUES (true),(false)) AS w(recent) LEFT JOIN activity USING(recent) GROUP BY recent
), daily AS (
  SELECT d::date AS day,
    CASE WHEN d::date>=bounds.usage_start::date THEN coalesce(a.people,0) END AS active,
    coalesce(n.people,0) AS signups,
    CASE WHEN d::date>=bounds.usage_start::date THEN coalesce(a.savers,0) END AS savers
  FROM generate_series(p_start::date,(p_end-interval '1 microsecond')::date,interval '1 day') d CROSS JOIN bounds
  LEFT JOIN (SELECT day, count(DISTINCT user_id) AS people, count(DISTINCT user_id) FILTER (WHERE tool IS NOT NULL) AS savers
    FROM events WHERE recent AND (event<>'saved' OR tool IS NOT NULL) GROUP BY day) a ON a.day=d::date
  LEFT JOIN (SELECT joined::date AS day,count(*) AS people FROM newcomers WHERE recent GROUP BY 1) n ON n.day=d::date
), adoption AS (
  SELECT tool,count(*) FILTER(WHERE recent) AS uses, count(DISTINCT user_id) FILTER(WHERE recent) AS people,
    count(DISTINCT user_id) FILTER(WHERE NOT recent) AS prior FROM events WHERE tool IS NOT NULL GROUP BY tool
), cohorts AS (
  SELECT date_trunc('week',joined)::date AS week, count(*) AS size,
    count(*) FILTER (WHERE eligible14) AS eligible14, count(*) FILTER (WHERE eligible14 AND week_two) AS returned14,
    count(*) FILTER (WHERE eligible60) AS eligible60, count(*) FILTER (WHERE eligible60 AND month_two) AS returned60
  FROM newcomers WHERE recent GROUP BY 1
), sources AS (
  SELECT v.source,v.medium,v.campaign,v.landing_page AS landing,count(*) AS visits,
    count(*) FILTER (WHERE v.signup_started_at<p_end) AS starts,
    count(*) FILTER (WHERE m.verified<p_end) AS confirmed,
    count(*) FILTER (WHERE m.verified<p_end AND n.completed) AS completed,
    count(*) FILTER (WHERE m.verified<p_end AND m.subscribed) AS subscribers
  FROM public.campaign_visits v LEFT JOIN members m ON m.id=v.user_id LEFT JOIN newcomers n ON n.id=v.user_id
  WHERE v.created_at>=p_start AND v.created_at<p_end AND (v.user_id IS NULL OR m.id IS NOT NULL)
  GROUP BY 1,2,3,4
), rates AS (
  SELECT currency, count(*) AS plans, round(sum(monthly),2) AS monthly,
    round(coalesce(sum(monthly) FILTER (WHERE canceling),0),2) AS ending
  FROM members WHERE subscribed AND currency IS NOT NULL GROUP BY currency
), plan_events AS (
  SELECT c.change,count(*) AS times,count(DISTINCT c.user_id) AS people
  FROM public.admin_plan_changes c JOIN members m ON m.id=c.user_id
  WHERE changed_at>=p_start AND changed_at<p_end GROUP BY c.change
)
SELECT jsonb_build_object(
  'current',(SELECT totals FROM periods WHERE recent), 'previous',(SELECT totals FROM periods WHERE NOT recent),
  'usageStart',(SELECT usage_start FROM bounds), 'trackingStart',(SELECT started_at FROM public.admin_measurement),
  'days',(SELECT jsonb_agg(to_jsonb(d) ORDER BY day) FROM daily d),
  'cohorts',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY week DESC) FROM cohorts c),'[]'),
  'features',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY people DESC,uses DESC,tool) FROM adoption a),'[]'),
  'campaigns',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY visits DESC,source,medium,campaign,landing) FROM sources s),'[]'),
  'newUsers',(SELECT jsonb_build_object('verified',count(*) FILTER(WHERE verified<p_end),
    'completed',count(*) FILTER(WHERE completed), 'saved',count(*) FILTER(WHERE saved),
    'subscribers',count(*) FILTER(WHERE subscribed),
    'unverifiedDay',count(*) FILTER(WHERE (verified IS NULL OR verified>=p_end) AND joined<=p_end-interval '24 hours')
  ) FROM newcomers WHERE recent),
  'methods',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY signups DESC,method) FROM
    (SELECT method,count(*) AS signups,count(*) FILTER(WHERE verified<p_end) AS verified,
      count(*) FILTER(WHERE saved) AS savers,count(*) FILTER(WHERE subscribed) AS subscribers FROM newcomers WHERE recent GROUP BY method) t),'[]'),
  'plans',(SELECT jsonb_build_object(
    'people',count(*),'subscribers',count(*) FILTER (WHERE subscribed),
    'monthly',count(*) FILTER (WHERE subscribed AND billing_interval='month'),
    'annual',count(*) FILTER (WHERE subscribed AND billing_interval='year'),
    'unpriced',count(*) FILTER (WHERE subscribed AND currency IS NULL),
    'trials',count(*) FILTER (WHERE tier='premium' AND status='trialing'),
    'endingTrials',count(*) FILTER (WHERE tier='premium' AND status='trialing' AND trial_end>now() AND trial_end<=now()+interval '7 days'),
    'grants',count(*) FILTER (WHERE tier='premium' AND status='active' AND NOT stripe),
    'delinquent',count(*) FILTER (WHERE stripe AND status IN ('past_due','unpaid')),
    'ending',count(*) FILTER (WHERE subscribed AND canceling),
    'rates',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY currency) FROM rates r),'[]'),
    'events',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY change) FROM plan_events e),'[]')
  ) FROM members),
  'mail',(SELECT jsonb_build_object(
    'mine',coalesce(public.signup_email_recipient_id()=p_reader,false),
    'configured',public.signup_email_recipient_id() IS NOT NULL,
    'sent',count(sent_at),'pending',count(*) FILTER (WHERE sent_at IS NULL AND attempts=0),
    'retrying',count(*) FILTER (WHERE sent_at IS NULL AND attempts>0 AND first_attempt_at>now()-interval '23 hours'),
    'review',count(*) FILTER (WHERE sent_at IS NULL AND first_attempt_at<=now()-interval '23 hours'),
    'lastSent',max(sent_at)
  ) FROM public.signup_email_outbox)
)
$$;
REVOKE ALL ON FUNCTION public.admin_growth(timestamptz,timestamptz,timestamptz,boolean,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_growth(timestamptz,timestamptz,timestamptz,boolean,jsonb,uuid) TO service_role;
COMMIT;
