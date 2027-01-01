-- One first-touch visit per short-lived browser ID. The public endpoint cannot
-- supply timestamps, change attribution or identify a person.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.campaign_visits (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  landing_page text NOT NULL CHECK (landing_page IN (
    '/', '/features', '/envelope-budgeting', '/jarback-vs-everydollar', '/jarback-vs-goodbudget',
    '/jarback-vs-rocket-money', '/jarback-vs-ynab', '/signup'
  )),
  source text NOT NULL CHECK (source IN (
    'untagged', 'other', 'google', 'bing', 'duckduckgo', 'youtube', 'reddit', 'facebook', 'instagram', 'meta',
    'tiktok', 'linkedin', 'x', 'threads', 'bluesky', 'pinterest', 'newsletter', 'podcast',
    'partner', 'community', 'referral', 'jarback', 'email', 'print'
  )),
  medium text NOT NULL CHECK (medium IN (
    'untagged', 'other', 'cpc', 'ppc', 'paid', 'paid-social', 'social', 'organic', 'email',
    'newsletter', 'referral', 'display', 'video', 'affiliate', 'sponsorship', 'link', 'qr'
  )),
  campaign text NOT NULL CHECK (campaign IN ('untagged', 'other') OR
    campaign ~ '^(campaign|launch|new-year|spring|summer|fall|winter|newsletter|budgeting|envelopes|free|premium|trial|comparison|sharing|referral)(-[0-9]{1,4})?$'),
  signup_started_at timestamptz,
  user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  CHECK (user_id IS NULL OR signup_started_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS campaign_visits_created ON public.campaign_visits(created_at);
ALTER TABLE public.campaign_visits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.campaign_visits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.campaign_visits TO service_role;

CREATE OR REPLACE FUNCTION public.record_campaign_visit(
  p_id uuid, p_landing_page text, p_source text, p_medium text, p_campaign text, p_signup boolean
) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  INSERT INTO public.campaign_visits AS v (id, landing_page, source, medium, campaign, signup_started_at)
  VALUES (p_id, p_landing_page, p_source, p_medium, p_campaign, CASE WHEN p_signup THEN now() END)
  ON CONFLICT (id) DO UPDATE SET signup_started_at = now()
    WHERE p_signup AND v.signup_started_at IS NULL AND v.created_at > now() - interval '30 minutes'
$$;
REVOKE ALL ON FUNCTION public.record_campaign_visit(uuid,text,text,text,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_campaign_visit(uuid,text,text,text,text,boolean) TO service_role;

-- Only a server-verified identity can reach this function. A successful
-- sign-in for an existing account, even from the signup page, never converts.
CREATE OR REPLACE FUNCTION public.confirm_campaign_signup(p_id uuid, p_user uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.campaign_visits AS v SET user_id = u.id
  FROM auth.users AS u
  WHERE v.id = p_id AND v.user_id IS NULL AND v.created_at > now() - interval '30 minutes'
    AND u.id = p_user AND u.email_confirmed_at IS NOT NULL AND u.created_at >= v.signup_started_at
    AND NOT EXISTS (SELECT 1 FROM public.campaign_visits WHERE user_id = u.id)
$$;
REVOKE ALL ON FUNCTION public.confirm_campaign_signup(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_campaign_signup(uuid,uuid) TO service_role;
COMMIT;
