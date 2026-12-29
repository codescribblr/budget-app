-- =====================================================
-- Migration: 192_stop_deleted_budgets.sql
-- Description: Deleting a budget stops everything that ran for it: API keys, AI
--              connections, bank connections, email imports, other integrations,
--              invitations and alerts still waiting to go out. Its records stay.
--              Budgets deleted before this are caught up.
-- =====================================================
BEGIN;

-- As in migration 045, but nobody can open a deleted budget. Its owner still could.
CREATE OR REPLACE FUNCTION public.user_has_account_access(account_id_param bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.budget_accounts b
    WHERE b.id = account_id_param AND b.deleted_at IS NULL AND (b.owner_id = auth.uid() OR EXISTS (
      SELECT 1 FROM public.account_users u WHERE u.account_id = b.id AND u.user_id = auth.uid() AND u.status = 'active'
    ))
  );
END $$;

CREATE OR REPLACE FUNCTION public.user_has_account_write_access(account_id_param bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.budget_accounts b
    WHERE b.id = account_id_param AND b.deleted_at IS NULL AND (b.owner_id = auth.uid() OR EXISTS (
      SELECT 1 FROM public.account_users u
      WHERE u.account_id = b.id AND u.user_id = auth.uid() AND u.status = 'active' AND u.role IN ('owner','editor')
    ))
  );
END $$;

CREATE FUNCTION public.stop_budget(p_budget bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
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

CREATE FUNCTION public.stop_deleted_budget() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.stop_budget(NEW.id);
  RETURN null;
END $$;
REVOKE ALL ON FUNCTION public.stop_deleted_budget() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER stop_deleted_budget AFTER UPDATE OF deleted_at ON public.budget_accounts
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION public.stop_deleted_budget();

SELECT public.stop_budget(id) FROM public.budget_accounts WHERE deleted_at IS NOT NULL;

COMMIT;
