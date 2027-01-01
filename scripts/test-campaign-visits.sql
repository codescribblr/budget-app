-- Run in an empty disposable database only. No live users or application data.
\set ON_ERROR_STOP on
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, created_at timestamptz, email_confirmed_at timestamptz);
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF;
END $$;
\ir ../migrations/207_campaign_visits.sql
\ir ../migrations/207_campaign_visits.sql

BEGIN;
DO $$
DECLARE
  guest uuid := gen_random_uuid();
  another uuid := gen_random_uuid();
  expired uuid := gen_random_uuid();
  prior_user uuid := gen_random_uuid();
  new_user uuid := gen_random_uuid();
  unconfirmed uuid := gen_random_uuid();
  privilege_role text;
BEGIN
  FOREACH privilege_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    ASSERT NOT has_table_privilege(privilege_role,'public.campaign_visits','SELECT,INSERT,UPDATE,DELETE');
    ASSERT NOT has_function_privilege(privilege_role,'public.record_campaign_visit(uuid,text,text,text,text,boolean)','EXECUTE');
    ASSERT NOT has_function_privilege(privilege_role,'public.confirm_campaign_signup(uuid,uuid)','EXECUTE');
  END LOOP;
  INSERT INTO auth.users VALUES
    (prior_user, now() - interval '1 second', now()), (new_user, now(), now()), (unconfirmed, now(), NULL);
  INSERT INTO public.campaign_visits(id, created_at, landing_page, source, medium, campaign, signup_started_at)
    VALUES(expired, now() - interval '30 minutes', '/', 'other', 'other', 'other', now() - interval '10 minutes');
  SET LOCAL ROLE service_role;
  PERFORM public.record_campaign_visit(guest,'/features','google','cpc','new-year-2027',false);
  PERFORM public.confirm_campaign_signup(guest,new_user);
  ASSERT (SELECT user_id IS NULL AND signup_started_at IS NULL FROM public.campaign_visits WHERE id=guest);
  PERFORM public.record_campaign_visit(guest,'/signup','other','other','other',true);
  PERFORM public.record_campaign_visit(guest,'/','reddit','social','launch',true);
  ASSERT (SELECT landing_page='/features' AND source='google' AND medium='cpc'
    AND campaign='new-year-2027' AND signup_started_at IS NOT NULL FROM public.campaign_visits WHERE id=guest);
  PERFORM public.confirm_campaign_signup(guest,prior_user);
  PERFORM public.confirm_campaign_signup(guest,unconfirmed);
  PERFORM public.confirm_campaign_signup(expired,new_user);
  ASSERT NOT EXISTS (SELECT FROM public.campaign_visits WHERE user_id IS NOT NULL);
  PERFORM public.confirm_campaign_signup(guest,new_user);
  PERFORM public.record_campaign_visit(another,'/signup','untagged','untagged','untagged',true);
  PERFORM public.confirm_campaign_signup(another,new_user);
  ASSERT (SELECT user_id=new_user FROM public.campaign_visits WHERE id=guest);
  ASSERT (SELECT user_id IS NULL FROM public.campaign_visits WHERE id=another);
  BEGIN
    PERFORM public.record_campaign_visit(gen_random_uuid(),'/','google','social','private text',false);
    RAISE EXCEPTION 'Arbitrary campaign accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RESET ROLE;
  DELETE FROM auth.users WHERE id=new_user;
  ASSERT NOT EXISTS (SELECT FROM public.campaign_visits WHERE id=guest);
END $$;
ROLLBACK;
