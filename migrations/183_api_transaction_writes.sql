-- =====================================================
-- Migration 183: API keys save transactions the way the app does
-- =====================================================
-- Description: Our API wrote straight to the transactions table, so deleting or
--              changing one left its envelopes with the wrong balance. The app's
--              save_transaction_command moves the money in the same step, but it
--              only answers to a signed-in person. Now our server can run it for an
--              API key too, as the person who made the key.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- See save_transaction_command. A p_id of null adds a transaction. Unlike
-- change_budget_for_agent this can delete one, so only our API uses it, never /mcp.
CREATE OR REPLACE FUNCTION public.save_transaction_for_key(p_budget bigint, p_id bigint, p_revision uuid, p_patch jsonb, p_delete boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  maker uuid;
BEGIN
  SELECT approved_by INTO maker FROM public.agent_actions
  WHERE id = public.agent_action_id() AND budget_account_id = p_budget AND status = 'started';
  IF maker IS NULL THEN
    RAISE EXCEPTION 'This change could not be recorded, so it was not made.' USING ERRCODE = '42501';
  END IF;
  -- These last until this request ends. The command checks that this person may still edit the budget.
  PERFORM set_config('request.jwt.claim.sub', maker::text, true),
    set_config('request.jwt.claims', jsonb_build_object('sub', maker, 'role', 'authenticated')::text, true);
  RETURN public.save_transaction_command(p_budget, p_id, p_revision, p_patch, p_delete, CASE WHEN p_id IS NULL THEN gen_random_uuid() END);
END $$;
REVOKE ALL ON FUNCTION public.save_transaction_for_key(bigint, bigint, uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_transaction_for_key(bigint, bigint, uuid, jsonb, boolean) TO service_role;

COMMIT;
