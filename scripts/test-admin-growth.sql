-- Run only in an empty disposable PostgreSQL database. No real mail is sent.
\set ON_ERROR_STOP on
CREATE SCHEMA auth;
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF;
END $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY, created_at timestamptz, email text, email_confirmed_at timestamptz,
 deleted_at timestamptz, banned_until timestamptz, raw_user_meta_data jsonb, raw_app_meta_data jsonb);
CREATE TABLE user_profiles(user_id uuid PRIMARY KEY,is_admin boolean);
CREATE TABLE user_subscriptions(user_id uuid UNIQUE,tier text,status text,stripe_subscription_id text,cancel_at_period_end boolean,
 trial_end timestamptz,billing_interval text,billing_currency text,billing_amount numeric);
CREATE TABLE budget_setups(user_id uuid,status text,completed_at timestamptz);
CREATE TABLE settings(user_id uuid,key text,value text,created_at timestamptz);
CREATE TABLE usage_events(user_id uuid,created_at timestamptz,event text,page text,device text,target text);
\ir ../migrations/206_signup_email_outbox.sql
\ir ../migrations/207_campaign_visits.sql
\ir ../migrations/209_admin_growth.sql
\ir ../migrations/209_admin_growth.sql
BEGIN;
DO $$
DECLARE
  owner_id uuid := gen_random_uuid(); first_id uuid := gen_random_uuid(); second_id uuid := gen_random_uuid();
  trial_id uuid := gen_random_uuid(); gift_id uuid := gen_random_uuid(); test_id uuid := gen_random_uuid();
  report jsonb; start_at timestamptz := '2026-01-01T00:00Z'; end_at timestamptz := '2026-04-01T00:00Z';
  names jsonb := '{"POST /api/transactions":"add_transaction"}';
BEGIN
 ASSERT NOT has_function_privilege('authenticated','public.admin_growth(timestamptz,timestamptz,timestamptz,boolean,jsonb,uuid)','EXECUTE');
 ASSERT NOT has_table_privilege('anon','public.admin_plan_changes','SELECT');
 ASSERT has_function_privilege('service_role','public.admin_growth(timestamptz,timestamptz,timestamptz,boolean,jsonb,uuid)','EXECUTE');
 report:=public.admin_growth(start_at,end_at,start_at-interval '90 days',false,names,owner_id);
 ASSERT report#>>'{current,active}'='0' AND jsonb_array_length(report->'days')=90 AND report->'features'='[]';
 ASSERT report#>'{days,0,active}'='null'::jsonb AND report#>>'{days,0,signups}'='0';
 INSERT INTO auth.users(id,created_at,email_confirmed_at,email) VALUES
   (owner_id,start_at,start_at,'admin@example.invalid'),(first_id,start_at,start_at,'person@example.invalid'),
   (second_id,start_at+interval '2 days',NULL,NULL),(trial_id,end_at-interval '1 day',NULL,NULL),
   (gift_id,start_at-interval '1 second',start_at,NULL),(test_id,end_at,NULL,NULL);
 INSERT INTO user_profiles VALUES(owner_id,true);
 PERFORM public.enable_signup_emails(owner_id);
 INSERT INTO budget_setups VALUES(first_id,'complete',start_at),(first_id,'complete',start_at),(second_id,'draft',null);
 INSERT INTO settings VALUES(first_id,'budget_wizard_completed','yes',start_at);
 INSERT INTO user_subscriptions(user_id,tier,status,stripe_subscription_id,billing_interval,billing_currency,billing_amount) VALUES
    (first_id,'premium','active','sub_1','year','usd',120),(second_id,'free','active','sub_2','month','usd',25),
    (trial_id,'premium','trialing','sub_3','month','usd',22),(gift_id,'premium','active',NULL,'month','usd',11),
    (owner_id,'premium','active','sub_4','month','eur',9),(NULL,'premium','active','sub_5','month','usd',95);
 UPDATE user_subscriptions SET status='active' WHERE user_id=first_id;
 ASSERT (SELECT count(*) FROM admin_plan_changes WHERE user_id=first_id)=1;
 INSERT INTO campaign_visits VALUES
   (gen_random_uuid(),start_at,'/','google','cpc','launch',start_at,first_id),
   (gen_random_uuid(),start_at,'/','google','cpc','launch',NULL,NULL),
   (gen_random_uuid(),start_at,'/','google','cpc','launch',start_at,owner_id);
 INSERT INTO usage_events VALUES
    (owner_id,start_at-interval '3 days','page_opened','/new','phone',NULL),
    (owner_id,start_at,'page_opened','/new','phone',NULL),
    (first_id,start_at,'page_opened','/new','desktop',NULL),
    (first_id,start_at,'saved','/new','desktop','POST /api/transactions'),
    (first_id,start_at,'saved','/new','desktop','POST /api/transactions'),
    (second_id,start_at+interval '3 days','saved','/new','desktop','POST /api/heartbeat'),
    (first_id,start_at+interval '7 days','field_used','/new','phone',NULL),
    (first_id,start_at+interval '60 days','page_opened','/new','phone',NULL),
    (second_id,end_at,'page_opened','/new','phone',NULL);
 report:=public.admin_growth(start_at,end_at,start_at-interval '90 days',false,names,owner_id);
 ASSERT report#>>'{current,signups}'='3' AND report#>>'{previous,signups}'='1';
 ASSERT report#>>'{days,0,active}'='1' AND report#>>'{days,1,active}'='0';
 ASSERT report#>>'{current,active}'='1' AND report#>>'{current,repeat}'='1';
 ASSERT report#>>'{current,contributors}'='1' AND report#>>'{features,0,uses}'='2';
 ASSERT report#>>'{newUsers,completed}'='1' AND report#>>'{newUsers,verified}'='1';
 ASSERT report#>>'{campaigns,0,visits}'='2' AND report#>>'{campaigns,0,confirmed}'='1' AND report#>>'{campaigns,0,completed}'='1';
 ASSERT report#>>'{plans,subscribers}'='1' AND report#>>'{plans,trials}'='1' AND report#>>'{plans,grants}'='1';
 ASSERT (report#>>'{plans,rates,0,monthly}')::numeric=10 AND report#>>'{mail,mine}'='true';
 ASSERT report#>>'{cohorts,0,eligible14}'='0' AND report#>>'{cohorts,1,eligible14}'='2';
 ASSERT report#>>'{cohorts,1,returned14}'='1' AND report#>>'{cohorts,1,returned60}'='0';
 ASSERT strpos(report::text,first_id::text)=0 AND strpos(report::text,'@')=0;
 report:=public.admin_growth(start_at,end_at,start_at-interval '90 days',true,names,owner_id);
 ASSERT report#>>'{current,signups}'='4' AND report#>>'{current,active}'='2' AND jsonb_array_length(report#>'{plans,rates}')=2;
 UPDATE user_subscriptions SET status='past_due' WHERE user_id=first_id;
 UPDATE user_subscriptions SET status='unpaid' WHERE user_id=first_id;
 ASSERT (SELECT count(*) FROM admin_plan_changes WHERE user_id=first_id AND change='payment_issue')=1;
END $$;
ROLLBACK;
