-- Empty disposable database only: psql -X -v ON_ERROR_STOP=1 -f scripts/test-admin-reliability.sql
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE TABLE user_profiles(user_id uuid PRIMARY KEY, is_admin boolean);
CREATE TABLE usage_events(
  id bigint GENERATED ALWAYS AS IDENTITY, user_id uuid, created_at timestamptz, event text,
  target text, details jsonb, device text, page text DEFAULT '/new/goals',
  version text DEFAULT 'r-120-1-0123456789ab', kind text DEFAULT 'typeerror'
);
CREATE TABLE interface_feedback(user_id uuid, created_at timestamptz, kind text);
CREATE TABLE help_article_feedback(user_id uuid, created_at timestamptz, was_helpful boolean);
\ir ../migrations/208_admin_reliability.sql

BEGIN;
DO $$
DECLARE
  member uuid := gen_random_uuid();
  second_member uuid := gen_random_uuid();
  admin uuid := gen_random_uuid();
  prior timestamptz := '2026-03-01T00:00Z';
  first_day timestamptz := '2026-03-08T00:00Z';
  until_day timestamptz := '2026-03-15T00:00Z';
  save text := 'POST /api/goals';
  signature text := 'public.admin_reliability(timestamptz,timestamptz,timestamptz,boolean)';
  r jsonb;
BEGIN
  ASSERT has_function_privilege('service_role', signature, 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', signature, 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', signature, 'EXECUTE');
  r := public.admin_reliability(first_day, until_day, prior, false);
  ASSERT r @> '{"current":{"writes":0,"affectedPeople":0,"feedback":{"helpful":0}},"previous":{"writes":0},"issues":[],"slowActions":[],"devices":[],"releases":[]}';
  INSERT INTO user_profiles VALUES (member, false), (admin, true);
  INSERT INTO usage_events (user_id, created_at, event, target, details, device) VALUES
    (member, prior - interval '1 second', 'saved', save, '{"took":88}', 'desktop'),
    (member, prior, 'failed', save, '{"status":503}', 'desktop'),
    (member, first_day, 'saved', save, '{"took":2000}', 'phone'),
    (member, first_day, 'saved', save, '{"took":1999}', 'phone'),
    (member, first_day, 'failed', save, '{"status":503,"took":9000}', 'desktop'),
    (member, first_day, 'failed', save, '{"status":503}', 'desktop'),
    (second_member, first_day, 'failed', save, '{"status":503}', 'phone'),
    (member, first_day, 'failed', 'GET /api/goals', '{"status":0}', 'desktop'),
    (member, first_day, 'failed', 'GET /api/goals', '{"status":403}', 'desktop'),
    (member, first_day, 'problem', NULL, NULL, 'phone'),
    (admin, first_day, 'failed', save, '{"status":401}', 'phone'),
    (admin, prior, 'failed', save, '{"status":409}', 'phone'),
    (member, until_day, 'saved', save, '{"took":55}', 'phone');
  INSERT INTO interface_feedback VALUES (member, first_day, 'problem'), (admin, first_day, 'missing'), (member, prior, 'positive');
  INSERT INTO help_article_feedback VALUES (member, first_day, true), (admin, first_day, false), (member, until_day, false);
  r := public.admin_reliability(first_day, until_day, prior, false);
  ASSERT r->'current' @> '{"writes":5,"failedWrites":3,"failedLoads":2,"affectedPeople":2,"js":1,"network":1,"client":1,"server":3,"other":0,"slowWrites":1,"timedWrites":2,"feedback":{"problem":1,"missing":0,"helpful":1,"unhelpful":0}}';
  ASSERT r->'previous' @> '{"writes":1,"failedWrites":1,"feedback":{"positive":1}}';
  ASSERT r->'issues'->0 @> '{"category":"server","status":503,"people":2,"phone":1,"count":3,"previousCount":1}';
  ASSERT r->'slowActions'->0 @> '{"timed":2,"slow":1,"p90Ms":2000,"people":1}';
  ASSERT r->'devices' @> '[{"device":"phone","writes":3,"failedWrites":1,"issues":2}]';
  ASSERT r->'releases' @> '[{"release":"r-120-1-0123456789ab","writes":5,"issues":6,"people":2}]';
  ASSERT r::text NOT LIKE '%' || member::text || '%';
  r := public.admin_reliability(first_day, until_day, prior, true);
  ASSERT r->'current' @> '{"writes":6,"failedWrites":4,"affectedPeople":3,"feedback":{"missing":1,"unhelpful":1}}';
  ASSERT r->'previous' @> '{"writes":2,"failedWrites":2}';
END $$;
ROLLBACK;
