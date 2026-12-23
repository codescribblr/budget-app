BEGIN;
-- Signup runs through Supabase Auth. Invitation checks use a server client.
-- Existing authenticated and service grants must survive without PUBLIC.
SET LOCAL lock_timeout = '5s';
DO $permissions$
DECLARE
  signature text;
  target regprocedure;
  signed_in boolean;
  backend boolean;
BEGIN
  IF has_schema_privilege('anon', 'public', 'CREATE')
    OR has_schema_privilege('authenticated', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Review public schema ownership before setting routine search paths';
  END IF;

  -- The two batch maintenance functions only exist in production.
  FOREACH signature IN ARRAY ARRAY[
    'backfill_global_merchant_patterns_batch(integer)',
    'cleanup_empty_merchant_groups(uuid)',
    'create_user_profile()',
    'emit_budget_sync()',
    'get_user_email(uuid)',
    'invalidate_linked_goal_plan()',
    'is_current_user_admin()',
    'on_transaction_created_global_merchant()',
    'prevent_admin_status_change()',
    'serialize_budget_balance_write()',
    'touch_transaction_revision()',
    'track_budget_resource()',
    'track_personal_preferences()',
    'unlinked_merchant_stats(uuid)',
    'update_global_merchant_pattern_usage_counts(integer)',
    'upsert_global_merchant_pattern(text)',
    'user_has_account_access(bigint)',
    'user_has_account_write_access(bigint)',
    'user_has_valid_invitation(bigint,text)',
    'user_is_account_member(bigint,uuid)'
  ] LOOP
    target := to_regprocedure('public.' || signature);
    IF target IS NULL THEN
      CONTINUE;
    END IF;
    signed_in := has_function_privilege('authenticated', target, 'EXECUTE');
    backend := has_function_privilege('service_role', target, 'EXECUTE');
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.%s FROM PUBLIC, anon', signature);
    IF has_function_privilege('anon', target, 'EXECUTE')
      OR has_function_privilege('authenticated', target, 'EXECUTE') IS DISTINCT FROM signed_in
      OR has_function_privilege('service_role', target, 'EXECUTE') IS DISTINCT FROM backend THEN
      RAISE EXCEPTION 'Unexpected role grants on %', signature;
    END IF;
  END LOOP;

  -- Use a fixed lookup order for existing unqualified app references.
  FOREACH signature IN ARRAY ARRAY[
    'get_user_last_activity(uuid[])',
    'backfill_global_merchant_patterns_batch(integer)',
    'update_global_merchant_pattern_usage_counts(integer)'
  ] LOOP
    IF to_regprocedure('public.' || signature) IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION public.%s SET search_path = pg_catalog, public, pg_temp', signature);
    END IF;
  END LOOP;
END
$permissions$;
COMMIT;
