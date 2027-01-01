-- Empty disposable PostgreSQL database only. Run psql -X -f scripts/test-signup-email.sql
\set ON_ERROR_STOP on
CREATE SCHEMA auth;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY, created_at timestamptz DEFAULT now(), email text,
  email_confirmed_at timestamptz, deleted_at timestamptz, banned_until timestamptz
);
CREATE TABLE public.user_profiles (user_id uuid PRIMARY KEY, is_admin boolean);
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;
INSERT INTO auth.users (id) VALUES (gen_random_uuid());
\ir ../migrations/206_signup_email_outbox.sql
\ir ../migrations/206_signup_email_outbox.sql

BEGIN;
DO $$
DECLARE
  admin uuid := gen_random_uuid();
  another uuid := gen_random_uuid();
  member uuid := gen_random_uuid();
  signup uuid := gen_random_uuid();
  claim record;
BEGIN
  ASSERT NOT has_table_privilege('authenticated', 'public.signup_email_outbox', 'SELECT');
  ASSERT NOT has_table_privilege('anon', 'public.signup_email_recipient', 'INSERT');
  ASSERT NOT has_function_privilege('authenticated', 'public.enable_signup_emails(uuid)', 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', 'public.claim_signup_emails(uuid)', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'public.verified_signup_admin_email(uuid)', 'EXECUTE');
  ASSERT has_function_privilege('service_role', 'public.claim_signup_emails(uuid)', 'EXECUTE');
  INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
    (admin, 'owner@example.test', NULL), (member, 'member@example.test', now()), (another, 'other@example.test', now());
  INSERT INTO public.user_profiles VALUES (admin, true), (member, false), (another, true);
  ASSERT public.enable_signup_emails(member) = 'forbidden';
  ASSERT public.enable_signup_emails(admin) = 'forbidden';
  UPDATE auth.users SET email_confirmed_at = now() WHERE id = admin;
  ASSERT public.enable_signup_emails(admin) = 'enabled';
  ASSERT public.enable_signup_emails(admin) = 'enabled';
  ASSERT public.enable_signup_emails(another) = 'taken';
  ASSERT public.signup_email_recipient_id() = admin;
  ASSERT NOT EXISTS (SELECT FROM public.signup_email_outbox);

  INSERT INTO auth.users (id) VALUES (signup);
  UPDATE auth.users SET email_confirmed_at = now() WHERE id = signup;
  ASSERT (SELECT count(*) FROM public.signup_email_outbox) = 1;
  ASSERT NOT EXISTS (SELECT FROM public.claim_signup_emails(member));
  UPDATE public.user_profiles SET is_admin = false WHERE user_id = admin;
  ASSERT public.signup_email_recipient_id() IS NULL;
  ASSERT NOT EXISTS (SELECT FROM public.claim_signup_emails(NULL));
  UPDATE public.user_profiles SET is_admin = true WHERE user_id = admin;
  UPDATE auth.users SET email = 'new-address@example.test' WHERE id = admin;
  SELECT * INTO STRICT claim FROM public.claim_signup_emails(signup);
  ASSERT claim.recipient = 'new-address@example.test' AND claim.attempts = 1 AND claim.user_id = signup;
  ASSERT NOT EXISTS (SELECT FROM public.claim_signup_emails(NULL));
  UPDATE public.signup_email_outbox SET next_attempt_at = now() WHERE user_id = signup;
  SELECT * INTO STRICT claim FROM public.claim_signup_emails(NULL);
  ASSERT claim.attempts = 2;
  UPDATE public.signup_email_outbox SET next_attempt_at = now(), first_attempt_at = now() - interval '23 hours' WHERE user_id = signup;
  ASSERT NOT EXISTS (SELECT FROM public.claim_signup_emails(NULL));
  UPDATE public.signup_email_outbox SET first_attempt_at = now(), sent_at = now() WHERE user_id = signup;
  ASSERT NOT EXISTS (SELECT FROM public.claim_signup_emails(signup));

  -- Delivery failure cannot prevent creation of a new login.
  ALTER TABLE public.signup_email_outbox ADD CONSTRAINT reject_test_insert CHECK (false) NOT VALID;
  INSERT INTO auth.users (id) VALUES (gen_random_uuid());
  ASSERT (SELECT count(*) FROM public.signup_email_outbox) = 1;
  DELETE FROM auth.users WHERE id = admin;
  ASSERT public.enable_signup_emails(another) = 'taken';
  ASSERT public.signup_email_recipient_id() IS NULL;
END $$;
ROLLBACK;
