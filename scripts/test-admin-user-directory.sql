-- Empty disposable database only: psql -X -v ON_ERROR_STOP=1 -f scripts/test-admin-user-directory.sql
\set ON_ERROR_STOP on
CREATE SCHEMA auth;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz,
  created_at timestamptz, last_sign_in_at timestamptz, deleted_at timestamptz);
CREATE TABLE user_profiles(user_id uuid PRIMARY KEY, is_admin boolean);
CREATE TABLE budget_setups(user_id uuid, status text, completed_at timestamptz);
CREATE TABLE settings(user_id uuid, key text, value text);
CREATE TABLE user_subscriptions(user_id uuid UNIQUE, tier text, status text, stripe_subscription_id text,
  trial_end timestamptz, current_period_end timestamptz, cancel_at_period_end boolean DEFAULT false);
CREATE TABLE ai_usage_tracking(user_id uuid, feature_type text, timestamp timestamptz);
\ir ../migrations/210_admin_user_directory.sql
\ir ../migrations/210_admin_user_directory.sql

BEGIN;
DO $$
DECLARE
  signature text;
  admin uuid := gen_random_uuid();
  trial uuid := gen_random_uuid();
  ended uuid := gen_random_uuid();
  active uuid := gen_random_uuid();
  late uuid := gen_random_uuid();
  gift uuid := gen_random_uuid();
  login timestamptz := '2026-02-15T08:15Z';
  r jsonb;
  ids text[];
BEGIN
  FOREACH signature IN ARRAY ARRAY['admin_setup_completed(uuid)', 'admin_user_summary(uuid,timestamptz)',
    'admin_user_directory(text,text,boolean,integer,integer)'] LOOP
    ASSERT has_function_privilege('service_role', signature, 'EXECUTE');
    ASSERT NOT has_function_privilege('anon', signature, 'EXECUTE');
    ASSERT NOT has_function_privilege('authenticated', signature, 'EXECUTE');
  END LOOP;
  ASSERT admin_user_directory('', 'all', true, 1, 50) = '{"total":0,"users":[]}'::jsonb;
  INSERT INTO auth.users
    SELECT gen_random_uuid(), 'test' || n || '@example.invalid', now(), now(), NULL, NULL FROM generate_series(1, 103) n;
  INSERT INTO auth.users VALUES
    (admin, 'admin@example.invalid', now(), now(), now(), NULL),
    (trial, 'trial@example.invalid', now(), now(), NULL, NULL),
    (ended, 'ending@example.invalid', now(), now(), NULL, NULL),
    (active, 'O''Brien%_@example.invalid', now(), login, login, NULL),
    (late, NULL, NULL, now(), NULL, NULL),
    (gift, 'grant@example.invalid', now(), now(), NULL, NULL),
    (gen_random_uuid(), 'removed@example.invalid', NULL, now(), NULL, now());
  INSERT INTO user_profiles VALUES (admin, true), (active, false);
  INSERT INTO user_subscriptions(user_id,tier,status,stripe_subscription_id,cancel_at_period_end) VALUES
    (admin,'premium','active','sub_admin',true), (trial,'premium','trialing','sub_trial',false),
    (ended,'premium','active','sub_ending',true), (active,'premium','active','sub_active',false),
    (late,'free','past_due','sub_late',false), (gift,'premium','active',NULL,false);
  INSERT INTO budget_setups VALUES (active,'complete',now()), (trial,'draft',NULL);
  INSERT INTO settings VALUES (trial,'budget_wizard_completed','false'), (gift,'budget_wizard_completed','2026-02-15');
  INSERT INTO ai_usage_tracking SELECT active,'chat',login FROM generate_series(1, 1005);
  INSERT INTO ai_usage_tracking VALUES (active,'reports',login - interval '1 day'), (gift,'reports',login);
  -- Tied signup timestamps and three pages must still return every matching ID exactly once.
  SELECT array_agg(item->>'id') INTO ids FROM generate_series(1,3) AS n,
    LATERAL jsonb_array_elements(admin_user_directory('', 'all', false, n, 50)->'users') AS item;
  ASSERT cardinality(ids) = 108 AND (SELECT count(DISTINCT id) FROM unnest(ids) AS id) = 108;
  ASSERT admin_user_directory('', 'all', false, 4, 50) = '{"total":108,"users":[]}'::jsonb;
  ASSERT admin_user_directory('', 'all', true, 1, 50)->>'total' = '109';
  ASSERT admin_user_directory('', 'subscribed', false, 1, 50)->>'total' = '2';
  ASSERT admin_user_directory('', 'ending', false, 1, 50)#>>'{users,0,id}' = ended::text;
  ASSERT admin_user_directory('', 'delinquent', false, 1, 50)#>>'{users,0,id}' = late::text;
  ASSERT admin_user_directory('', 'unverified', true, 1, 50)->>'total' = '1';
  ASSERT admin_user_directory('', 'trial', false, 1, 50) @> '{"total":1,"users":[{"wizardCompleted":false,"isTrialing":true}]}';
  ASSERT admin_user_directory(upper(gift::text), 'all', false, 1, 50) @> '{"total":1,"users":[{"subscribed":false,"wizardCompleted":true}]}';
  ASSERT admin_user_directory('_', 'all', false, 1, 50)->>'total' = '1';
  r := admin_user_directory('o''BRIEN%', 'all', false, 1, 50);
  ASSERT r @> '{"total":1,"users":[{"wizardCompleted":true,"isPremium":true,"subscribed":true}]}';
  ASSERT (r#>>'{users,0,lastSignInAt}')::timestamptz = login;
  ASSERT NOT (r->'users'->0 ? 'lastActivityAt');
  ASSERT admin_user_summary(active, login) @> '{"wizardCompleted":true,"totalRequests":1006,"today":{"chat":1005,"reports":0},"allTime":{"reports":1}}';
  ASSERT admin_user_summary(trial, login) = '{"wizardCompleted":false,"totalRequests":0,"today":{},"allTime":{}}'::jsonb;
END $$;
ROLLBACK;
