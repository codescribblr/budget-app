-- Run against a migrated test database. All fixtures are rolled back.
BEGIN;
CREATE TEMP TABLE assistant_fixture (owner_id uuid, member_id uuid, budget integer, request uuid, conversation uuid, report uuid);
INSERT INTO assistant_fixture(owner_id,member_id,request) VALUES(gen_random_uuid(),gen_random_uuid(),gen_random_uuid());
INSERT INTO auth.users(id) SELECT owner_id FROM assistant_fixture UNION ALL SELECT member_id FROM assistant_fixture;
WITH created AS (INSERT INTO public.budget_accounts(owner_id,name) SELECT owner_id,'Assistant test' FROM assistant_fixture RETURNING id)
UPDATE assistant_fixture SET budget=(SELECT id FROM created);
INSERT INTO public.account_users(account_id,user_id,role,status) SELECT budget,member_id,'viewer','active' FROM assistant_fixture;
INSERT INTO public.ai_chat_limits(account_id,monthly) SELECT budget,1 FROM assistant_fixture;
DO $$
DECLARE f assistant_fixture; receipt jsonb; cid uuid;
BEGIN
  SELECT * INTO f FROM assistant_fixture;
  receipt := public.assistant_chat_quota(f.owner_id,f.budget,15,f.request);
  IF (receipt->>'blocked')::boolean THEN RAISE EXCEPTION 'First request blocked'; END IF;
  cid := public.finish_assistant_turn(f.request,f.owner_id,f.budget,NULL,'Show my spending','Report ready',
    '{"title":"Private spending"}','weekly',20,200);
  UPDATE assistant_fixture SET conversation=cid, report=(SELECT id FROM public.ai_reports WHERE conversation_id=cid);
  receipt := public.assistant_chat_quota(f.owner_id,f.budget,15,f.request);
  IF (receipt->>'conversationId')::uuid IS DISTINCT FROM cid THEN RAISE EXCEPTION 'Retry did not return original conversation'; END IF;
  receipt := public.assistant_chat_quota(f.member_id,f.budget,15,gen_random_uuid());
  IF (receipt->>'blocked')::boolean IS DISTINCT FROM true OR (receipt#>>'{windows,monthly,remaining}')::integer <> 0 THEN
    RAISE EXCEPTION 'Member did not share budget cap'; END IF;
  -- An old usage record must not keep the new month blocked.
  UPDATE public.ai_usage_tracking SET timestamp=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '1 second' WHERE id=f.request;
  receipt := public.assistant_chat_quota(f.member_id,f.budget,15,NULL);
  IF (receipt->>'blocked')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'Monthly reset failed'; END IF;
  PERFORM public.assistant_chat_quota(f.member_id,f.budget,15,gen_random_uuid());
  UPDATE public.ai_usage_tracking SET timestamp=now()-interval '16 minutes'
    WHERE account_id=f.budget AND user_id=f.member_id AND request_metadata @> '{"reserved":true}';
  receipt := public.assistant_chat_quota(f.member_id,f.budget,15,NULL);
  IF (receipt->>'blocked')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'Abandoned request consumed allowance'; END IF;
END $$;
GRANT SELECT ON assistant_fixture TO authenticated;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',(SELECT owner_id::text FROM assistant_fixture),true);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.ai_reports WHERE id=(SELECT report FROM assistant_fixture)) THEN RAISE EXCEPTION 'Owner cannot open report'; END IF;
  IF has_function_privilege(current_user,'public.assistant_chat_quota(uuid,integer,integer,uuid)','EXECUTE')
    OR has_table_privilege(current_user,'public.ai_chat_limits','UPDATE') THEN RAISE EXCEPTION 'Client can manage quotas'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub',(SELECT member_id::text FROM assistant_fixture),true);
DO $$ BEGIN
  IF NOT public.user_has_account_access((SELECT budget FROM assistant_fixture)) THEN RAISE EXCEPTION 'Fixture is not a budget member'; END IF;
  IF EXISTS (SELECT 1 FROM public.ai_reports WHERE id=(SELECT report FROM assistant_fixture)) THEN RAISE EXCEPTION 'Shared budget member saw private report'; END IF;
END $$;
ROLLBACK;
