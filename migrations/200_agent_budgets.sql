-- =====================================================
-- Migration: 200_agent_budgets.sql
-- Description: One AI connection can cover several budgets its owner has.
--              api_keys.budget_account_id stays its first budget, so connections
--              and API keys that exist work as before. agent_extra_budgets holds
--              the others. Ordinary API keys never have any.
--              Deleting a budget takes it off every connection, and ends only the
--              ones with nothing left.
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The pair is unique but isn't the primary key. PostgREST would read that as a second way from
-- api_keys to budget_accounts, and refuse every query that follows the first without naming it.
CREATE TABLE public.agent_extra_budgets (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  api_key_id uuid NOT NULL REFERENCES public.api_keys(id) ON DELETE CASCADE,
  budget_account_id bigint NOT NULL REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  UNIQUE (api_key_id, budget_account_id)
);
CREATE INDEX agent_extra_budgets_budget ON public.agent_extra_budgets(budget_account_id);
ALTER TABLE public.agent_extra_budgets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_extra_budgets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.agent_extra_budgets TO service_role;

-- What the owner ticked on the approval page, until the app picks up its sign-in.
ALTER TABLE public.agent_codes ADD COLUMN extra_budgets bigint[] NOT NULL DEFAULT '{}';

-- The budgets a connection may use right now. One that was deleted, or that the
-- person who approved it no longer owns, isn't there.
CREATE FUNCTION public.agent_budgets(p_key uuid) RETURNS TABLE(id bigint, name text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT b.id, b.name::text
  FROM public.api_keys k JOIN public.budget_accounts b ON b.owner_id = k.created_by AND b.deleted_at IS NULL
  WHERE k.id = p_key AND (b.id = k.budget_account_id
    OR EXISTS (SELECT 1 FROM public.agent_extra_budgets e WHERE e.api_key_id = k.id AND e.budget_account_id = b.id))
  ORDER BY b.id
$$;
REVOKE ALL ON FUNCTION public.agent_budgets(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_budgets(uuid) TO service_role;

-- Sets every budget a connection covers. False, with nothing changed, when the
-- connection isn't this person's AI app or one of the budgets isn't theirs.
CREATE FUNCTION public.set_agent_budgets(p_key uuid, p_owner uuid, p_budgets bigint[]) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  first_budget bigint;
  theirs integer;
BEGIN
  -- Held in the same order as a budget being deleted, which locks the budget and then its connections.
  PERFORM 1 FROM public.budget_accounts WHERE id = ANY(p_budgets) AND owner_id = p_owner AND deleted_at IS NULL ORDER BY id FOR SHARE;
  GET DIAGNOSTICS theirs = ROW_COUNT;
  IF theirs = 0 OR theirs <> (SELECT count(DISTINCT wanted) FROM unnest(p_budgets) wanted) THEN RETURN false; END IF;
  SELECT budget_account_id INTO first_budget FROM public.api_keys
    WHERE id = p_key AND created_by = p_owner AND revoked_at IS NULL AND (agent_client_id IS NOT NULL OR starts_with(key_prefix, 'jbk_ak_'))
    FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF first_budget <> ALL(p_budgets) THEN
    first_budget := p_budgets[1];
    UPDATE public.api_keys SET budget_account_id = first_budget, updated_at = now() WHERE id = p_key;
  END IF;
  DELETE FROM public.agent_extra_budgets WHERE api_key_id = p_key AND (budget_account_id = first_budget OR budget_account_id <> ALL(p_budgets));
  INSERT INTO public.agent_extra_budgets(api_key_id, budget_account_id)
    SELECT p_key, wanted FROM unnest(p_budgets) wanted WHERE wanted <> first_budget ON CONFLICT DO NOTHING;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.set_agent_budgets(uuid, uuid, bigint[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_agent_budgets(uuid, uuid, bigint[]) TO service_role;

-- As in migration 179, but an action can name any budget its connection covers.
CREATE OR REPLACE FUNCTION public.start_agent_action(p_budget bigint, p_key uuid, p_tool text, p_request jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.agent_action_id() IS NULL THEN
    RAISE EXCEPTION 'This change could not be recorded, so it was not started.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.agent_actions(id, budget_account_id, api_key_id, app_name, app_host, approved_by, tool, request)
  SELECT public.agent_action_id(), p_budget, k.id, k.name, k.agent_host, k.created_by, p_tool, coalesce(p_request, '{}')
  FROM public.api_keys k
  WHERE k.id = p_key AND k.revoked_at IS NULL
    AND (k.budget_account_id = p_budget
      OR EXISTS (SELECT 1 FROM public.agent_extra_budgets e WHERE e.api_key_id = k.id AND e.budget_account_id = p_budget))
    AND (k.expires_at IS NULL OR k.expires_at > now())
    AND jsonb_path_exists(k.permissions, '$[*] ? (@ like_regex ":write$")');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This connection is not allowed to change this budget.' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.start_agent_action(bigint, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_agent_action(bigint, uuid, text, jsonb) TO service_role;

-- As in migration 192, but a connection that covers other budgets goes on with those.
CREATE OR REPLACE FUNCTION public.stop_budget(p_budget bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.agent_extra_budgets WHERE budget_account_id = p_budget;
  WITH next AS (
    DELETE FROM public.agent_extra_budgets WHERE id IN (
      SELECT min(e.id) FROM public.agent_extra_budgets e
      JOIN public.api_keys k ON k.id = e.api_key_id AND k.budget_account_id = p_budget AND k.revoked_at IS NULL
      JOIN public.budget_accounts b ON b.id = e.budget_account_id AND b.deleted_at IS NULL
      GROUP BY e.api_key_id
    ) RETURNING api_key_id, budget_account_id
  )
  UPDATE public.api_keys k SET budget_account_id = next.budget_account_id, updated_at = now() FROM next WHERE k.id = next.api_key_id;
  -- An AI app signs in through an api_keys row too, so this ends both.
  UPDATE public.api_keys SET revoked_at = now(), updated_at = now() WHERE budget_account_id = p_budget AND revoked_at IS NULL;
  -- The app still has to tell the bank provider. It keeps trying until that works.
  UPDATE public.plaid_items SET lifecycle = 'disconnecting', incident = NULL, revision = gen_random_uuid(), next_check = now()
    WHERE account_id = p_budget AND lifecycle IN ('active','paused');
  DELETE FROM public.plaid_link_sessions WHERE account_id = p_budget;
  UPDATE public.automatic_import_setups SET is_active = false WHERE account_id = p_budget AND is_active;
  UPDATE public.integration_settings SET is_enabled = false WHERE account_id = p_budget AND is_enabled;
  UPDATE public.account_invitations SET expires_at = now() WHERE account_id = p_budget AND accepted_at IS NULL AND expires_at > now();
  UPDATE public.notifications SET sent_at = now() WHERE budget_account_id = p_budget AND scheduled_for IS NOT NULL AND sent_at IS NULL;
END $$;
REVOKE ALL ON FUNCTION public.stop_budget(bigint) FROM PUBLIC, anon, authenticated;

COMMIT;
