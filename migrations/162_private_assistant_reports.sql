BEGIN;

-- The existing user daily allowance also applies across all budgets. Optional
-- budget allowances are shared by the members of that budget, in UTC.
CREATE TABLE public.ai_chat_limits (
  account_id integer PRIMARY KEY REFERENCES public.budget_accounts ON DELETE CASCADE,
  daily integer CHECK (daily >= 0),
  weekly integer CHECK (weekly >= 0),
  monthly integer CHECK (monthly >= 0)
);
ALTER TABLE public.ai_chat_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_chat_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ai_chat_limits TO service_role;

CREATE TABLE public.ai_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.ai_conversations ON DELETE CASCADE,
  title text NOT NULL,
  definition jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cadence text CHECK (cadence IN ('weekly', 'monthly')),
  next_review date,
  CHECK ((cadence IS NULL) = (next_review IS NULL))
);
CREATE INDEX ai_reports_conversation ON public.ai_reports (conversation_id, created_at DESC);
ALTER TABLE public.ai_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ai_reports TO authenticated;
GRANT ALL ON public.ai_reports TO service_role;
CREATE POLICY ai_reports_private ON public.ai_reports FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.ai_conversations c WHERE c.id = conversation_id
    AND c.user_id = (SELECT auth.uid()) AND public.user_has_account_access(c.account_id))
);

-- Only the server can reserve a chat request against a shared budget.
ALTER POLICY ai_usage_user_insert ON public.ai_usage_tracking WITH CHECK (
  user_id = (SELECT auth.uid()) AND public.user_has_account_access(account_id) AND feature_type <> 'chat'
);

CREATE FUNCTION public.assistant_chat_quota(p_user uuid, p_account integer, p_daily integer,
  p_request uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' SET timezone = 'UTC' AS $$
DECLARE
  limits public.ai_chat_limits%ROWTYPE;
  user_day integer;
  budget_day integer;
  budget_week integer;
  budget_month integer;
  result jsonb;
  blocked boolean;
  prior public.ai_usage_tracking%ROWTYPE;
BEGIN
  -- Recover an interrupted server request, including one from another budget
  -- that counts toward this user's daily allowance. Completed turns never expire.
  DELETE FROM public.ai_usage_tracking WHERE feature_type='chat'
    AND (account_id=p_account OR user_id=p_user)
    AND timestamp < now() - interval '15 minutes'
    AND request_metadata @> '{"reserved":true}';
  IF p_request IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(162, hashtext(p_user::text));
    PERFORM pg_advisory_xact_lock(163, p_account);
    SELECT * INTO prior FROM public.ai_usage_tracking WHERE id = p_request;
    IF FOUND THEN
      IF prior.user_id <> p_user OR prior.account_id <> p_account THEN
        RAISE EXCEPTION 'Request already used';
      END IF;
      RETURN jsonb_build_object('duplicate', true, 'conversationId', prior.request_metadata->>'conversationId');
    END IF;
  END IF;
  SELECT * INTO limits FROM public.ai_chat_limits WHERE account_id = p_account;
  SELECT count(*) INTO user_day FROM public.ai_usage_tracking
    WHERE user_id=p_user AND feature_type='chat' AND timestamp >= current_date;
  SELECT count(*) FILTER (WHERE timestamp >= current_date),
    count(*) FILTER (WHERE timestamp >= date_trunc('week', now())),
    count(*) FILTER (WHERE timestamp >= date_trunc('month', now()))
    INTO budget_day, budget_week, budget_month FROM public.ai_usage_tracking
    WHERE account_id=p_account AND feature_type='chat'
      AND timestamp >= least(date_trunc('week', now()), date_trunc('month', now()));
  result := jsonb_build_object(
    'daily', jsonb_build_object('limit',p_daily,'remaining',greatest(0,p_daily-user_day),'resetAt',date_trunc('day',now()) + interval '1 day'),
    'budgetDaily', jsonb_build_object('limit',limits.daily,'remaining',limits.daily-budget_day,'resetAt',date_trunc('day',now()) + interval '1 day'),
    'weekly', jsonb_build_object('limit',limits.weekly,'remaining',limits.weekly-budget_week,'resetAt',date_trunc('week',now()) + interval '1 week'),
    'monthly', jsonb_build_object('limit',limits.monthly,'remaining',limits.monthly-budget_month,'resetAt',date_trunc('month',now()) + interval '1 month')
  );
  blocked := user_day >= p_daily OR budget_day >= coalesce(limits.daily,2147483647)
    OR budget_week >= coalesce(limits.weekly,2147483647) OR budget_month >= coalesce(limits.monthly,2147483647);
  IF p_request IS NOT NULL AND NOT blocked THEN
    INSERT INTO public.ai_usage_tracking(id,user_id,account_id,feature_type,request_metadata)
      VALUES(p_request,p_user,p_account,'chat','{"reserved":true}');
  END IF;
  RETURN jsonb_build_object('windows',result,'blocked',blocked);
END $$;

-- Save the message pair, its report and usage together. A lost HTTP response
-- can be retried with the same request ID without generating a second report.
CREATE FUNCTION public.finish_assistant_turn(p_request uuid,p_user uuid,p_account integer,
  p_conversation uuid,p_query text,p_answer text,p_report jsonb,p_cadence text,p_tokens integer,p_latency integer)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' SET timezone = 'UTC' AS $$
DECLARE
  cid uuid;
  rid uuid;
  usage public.ai_usage_tracking%ROWTYPE;
BEGIN
  SELECT * INTO STRICT usage FROM public.ai_usage_tracking WHERE id=p_request AND user_id=p_user
    AND account_id=p_account AND feature_type='chat' FOR UPDATE;
  IF usage.request_metadata->>'conversationId' IS NOT NULL THEN
    RETURN (usage.request_metadata->>'conversationId')::uuid;
  END IF;
  IF usage.request_metadata->>'reserved' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Invalid reservation'; END IF;
  IF p_conversation IS NULL THEN
    INSERT INTO public.ai_conversations(user_id,account_id,title)
      VALUES(p_user,p_account,left(p_query,80)) RETURNING id INTO cid;
  ELSE
    SELECT id INTO STRICT cid FROM public.ai_conversations WHERE id=p_conversation AND user_id=p_user
      AND account_id=p_account AND NOT is_archived FOR UPDATE;
  END IF;
  IF p_report IS NOT NULL THEN
    INSERT INTO public.ai_reports(conversation_id,title,definition,cadence,next_review)
      VALUES(cid,p_report->>'title',p_report,p_cadence,
        CASE p_cadence WHEN 'weekly' THEN current_date+7 WHEN 'monthly' THEN (current_date+interval '1 month')::date END)
      RETURNING id INTO rid;
  END IF;
  UPDATE public.ai_conversations SET messages = messages || jsonb_build_array(
    jsonb_build_object('role','user','content',p_query,'timestamp',now()),
    jsonb_strip_nulls(jsonb_build_object('role','assistant','content',p_answer,'timestamp',now(),'reportId',rid,'reportTitle',p_report->>'title'))
  ) WHERE id=cid;
  UPDATE public.ai_usage_tracking SET tokens_used=p_tokens,response_time_ms=p_latency,
    request_metadata=jsonb_build_object('conversationId',cid) WHERE id=p_request;
  RETURN cid;
END $$;
REVOKE ALL ON FUNCTION public.assistant_chat_quota(uuid,integer,integer,uuid),
 public.finish_assistant_turn(uuid,uuid,integer,uuid,text,text,jsonb,text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistant_chat_quota(uuid,integer,integer,uuid),
 public.finish_assistant_turn(uuid,uuid,integer,uuid,text,text,jsonb,text,integer,integer) TO service_role;
COMMIT;
