-- Saving part of a retirement plan keeps the rest of it.
--
-- Without parentheses, Postgres read `old || patch -> 'settings'` as `(old || patch) -> 'settings'`,
-- so the saved plan became only what was sent. This is the function from migration 139 with
-- that one expression fixed. Saving a whole plan gives the same result as before.
BEGIN;
CREATE OR REPLACE FUNCTION public.save_personal_preferences(p_kind text,p_revision uuid,p_patch jsonb,p_type_id text DEFAULT null)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_row jsonb; saved jsonb; allowed text[];
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in again.' USING ERRCODE='42501'; END IF;
  -- Serialize creation too, when there is no row to lock yet.
  PERFORM pg_advisory_xact_lock(hashtextextended('personal-settings:'||auth.uid()::text,0));
  allowed:=CASE p_kind WHEN 'profile' THEN ARRAY['birth_year'] WHEN 'forecast' THEN ARRAY['settings'] WHEN 'notification' THEN ARRAY['emailEnabled','inAppEnabled','settings'] END;
  IF allowed IS NULL OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k<>ALL(allowed)) THEN RAISE EXCEPTION 'Invalid preferences.' USING ERRCODE='22023'; END IF;
  CASE p_kind
    WHEN 'profile' THEN SELECT to_jsonb(p) INTO old_row FROM public.user_profiles p WHERE user_id=auth.uid() FOR UPDATE;
    WHEN 'forecast' THEN SELECT to_jsonb(p) INTO old_row FROM public.forecast_settings p WHERE user_id=auth.uid() FOR UPDATE;
    WHEN 'notification' THEN SELECT to_jsonb(p) INTO old_row FROM public.user_notification_preferences p WHERE user_id=auth.uid() AND notification_type_id=p_type_id FOR UPDATE;
  END CASE;
  IF (old_row->>'revision')::uuid IS DISTINCT FROM p_revision THEN
    RETURN jsonb_build_object('status','conflict','latest',old_row-'is_admin'); END IF;
  CASE p_kind
    WHEN 'profile' THEN
      IF p_patch->>'birth_year' IS NOT NULL AND (p_patch->>'birth_year')::integer NOT BETWEEN 1900 AND extract(year FROM current_date) THEN RAISE EXCEPTION 'Enter a valid birth year.' USING ERRCODE='22023'; END IF;
      INSERT INTO public.user_profiles(user_id,birth_year) VALUES(auth.uid(),(p_patch->>'birth_year')::integer)
      ON CONFLICT(user_id) DO UPDATE SET birth_year=excluded.birth_year,updated_at=now() RETURNING jsonb_build_object('birth_year',birth_year,'revision',revision) INTO saved;
    WHEN 'forecast' THEN
      INSERT INTO public.forecast_settings(user_id,settings) VALUES(auth.uid(),coalesce(old_row->'settings','{}')||(p_patch->'settings'))
      ON CONFLICT(user_id) DO UPDATE SET settings=excluded.settings,updated_at=now() RETURNING to_jsonb(forecast_settings.*) INTO saved;
    WHEN 'notification' THEN
      IF p_type_id IS NULL THEN RAISE EXCEPTION 'Select a notification type.' USING ERRCODE='22023'; END IF;
      INSERT INTO public.user_notification_preferences(user_id,notification_type_id,email_enabled,in_app_enabled,settings)
      VALUES(auth.uid(),p_type_id,coalesce((p_patch->>'emailEnabled')::boolean,(old_row->>'email_enabled')::boolean,true),coalesce((p_patch->>'inAppEnabled')::boolean,(old_row->>'in_app_enabled')::boolean,true),coalesce(p_patch->'settings',old_row->'settings','{}'))
      ON CONFLICT(user_id,notification_type_id) DO UPDATE SET email_enabled=excluded.email_enabled,in_app_enabled=excluded.in_app_enabled,settings=excluded.settings,updated_at=now() RETURNING to_jsonb(user_notification_preferences.*) INTO saved;
  END CASE;
  RETURN jsonb_build_object('status','saved','record',saved);
END $$;
COMMIT;
