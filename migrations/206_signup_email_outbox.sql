-- Migration: 206_signup_email_outbox.sql
-- Description: Queue one private admin alert when Supabase creates a new login.
-- Existing users, later sign-ins and budget creation do not enqueue anything.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Only an authenticated admin can opt in via the server. The destination is
-- locked to their login, never to a client-supplied address or a future admin.
CREATE TABLE IF NOT EXISTS public.signup_email_recipient (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
ALTER TABLE public.signup_email_recipient ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.signup_email_recipient FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.verified_signup_admin_email(p_user_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT nullif(u.email, '') FROM public.user_profiles p JOIN auth.users u ON u.id = p.user_id
  WHERE p.user_id = p_user_id AND p.is_admin AND u.email_confirmed_at IS NOT NULL
    AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
$$;
REVOKE ALL ON FUNCTION public.verified_signup_admin_email(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.signup_email_recipient_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT r.user_id FROM public.signup_email_recipient r
  WHERE public.verified_signup_admin_email(r.user_id) IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.signup_email_recipient_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.signup_email_recipient_id() TO service_role;

CREATE OR REPLACE FUNCTION public.enable_signup_emails(p_user_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.verified_signup_admin_email(p_user_id) IS NULL THEN RETURN 'forbidden'; END IF;
  INSERT INTO public.signup_email_recipient (user_id) VALUES (p_user_id) ON CONFLICT DO NOTHING;
  IF EXISTS (SELECT 1 FROM public.signup_email_recipient r WHERE r.user_id = p_user_id)
    THEN RETURN 'enabled'; END IF;
  RETURN 'taken';
END $$;
REVOKE ALL ON FUNCTION public.enable_signup_emails(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enable_signup_emails(uuid) TO service_role;

CREATE TABLE IF NOT EXISTS public.signup_email_outbox (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  signed_up_at timestamptz NOT NULL DEFAULT now(),
  first_attempt_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS signup_email_due ON public.signup_email_outbox (next_attempt_at) WHERE sent_at IS NULL;
ALTER TABLE public.signup_email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.signup_email_outbox FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE ON public.signup_email_outbox TO service_role;

CREATE OR REPLACE FUNCTION public.queue_signup_email() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.signup_email_recipient_id() IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.signup_email_outbox (user_id, signed_up_at)
  VALUES (NEW.id, coalesce(NEW.created_at, now())) ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- An alert must never make a signup fail. Do not log the email or account ID.
  RAISE WARNING 'Could not queue a signup email (%)', SQLSTATE;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.queue_signup_email() FROM PUBLIC, anon, authenticated;
-- The migration role has TRIGGER on auth.users but doesn't own the table.
-- Replacing a trigger uses that grant. Dropping an existing one requires ownership.
CREATE OR REPLACE TRIGGER queue_signup_email AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.queue_signup_email();

-- A callback may pick up its own new login. A worker can also catch direct
-- email signups and recover interrupted attempts without racing the callback.
CREATE OR REPLACE FUNCTION public.claim_signup_emails(p_user_id uuid)
RETURNS TABLE (user_id uuid, signed_up_at timestamptz, attempts integer, recipient text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE destination text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.signup_email_outbox q WHERE q.sent_at IS NULL AND q.next_attempt_at <= now()
      AND (p_user_id IS NULL OR q.user_id = p_user_id)
  ) THEN RETURN; END IF;
  SELECT public.verified_signup_admin_email(r.user_id) INTO destination FROM public.signup_email_recipient r;
  IF destination IS NULL THEN RETURN; END IF;

  RETURN QUERY
  WITH due AS (
    SELECT q.user_id FROM public.signup_email_outbox q
    WHERE q.sent_at IS NULL AND q.next_attempt_at <= now()
      AND (p_user_id IS NULL OR q.user_id = p_user_id)
      -- Resend remembers a key for 24 hours. Leave older uncertain sends for review.
      AND (q.first_attempt_at IS NULL OR q.first_attempt_at > now() - interval '23 hours')
    ORDER BY q.next_attempt_at, q.user_id
    LIMIT 10 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.signup_email_outbox q
    SET attempts = q.attempts + 1, first_attempt_at = coalesce(q.first_attempt_at, now()),
        next_attempt_at = now() + interval '5 minutes' * power(2, least(q.attempts, 5))
    FROM due WHERE q.user_id = due.user_id
    RETURNING q.user_id, q.signed_up_at, q.attempts, destination;
END $$;
REVOKE ALL ON FUNCTION public.claim_signup_emails(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_signup_emails(uuid) TO service_role;
COMMIT;
