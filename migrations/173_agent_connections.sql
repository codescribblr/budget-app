-- =====================================================
-- Migration 173: Connect AI agents to a budget
-- =====================================================
-- Description: Lets an AI app such as Claude or Gemini sign in and read one
--              budget. A connection is an api_keys row that no key can open, so
--              permissions, activity, limits and disconnecting work as they do
--              for API keys. Only the server can read or write the new tables.
-- Date: 2026-12-26
-- =====================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Apps that registered themselves. Registering grants nothing until an owner approves it.
CREATE TABLE IF NOT EXISTS public.agent_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  redirect_uris text[] NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 1 AND 10),
  -- Null for an app that cannot keep a secret. It proves itself with PKCE alone.
  secret_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.api_keys ADD COLUMN IF NOT EXISTS agent_client_id uuid
  REFERENCES public.agent_clients(id) ON DELETE CASCADE;
-- The site the owner was sent back to on approval. An app picks its own name and
-- may register several addresses, so this is what tells an owner who is connected.
ALTER TABLE public.api_keys ADD COLUMN IF NOT EXISTS agent_host text;
CREATE INDEX IF NOT EXISTS api_keys_agent_client ON public.api_keys(agent_client_id) WHERE agent_client_id IS NOT NULL;

-- One approval, waiting a few minutes to be exchanged once. Only hashes are stored.
CREATE TABLE IF NOT EXISTS public.agent_codes (
  code_hash text PRIMARY KEY,
  client_id uuid NOT NULL REFERENCES public.agent_clients(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  budget_account_id bigint NOT NULL REFERENCES public.budget_accounts(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  -- Set once exchanged, so a stolen copy of the code can end what it opened.
  api_key_id uuid REFERENCES public.api_keys(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS agent_codes_client ON public.agent_codes(client_id);

CREATE TABLE IF NOT EXISTS public.agent_tokens (
  token_hash text PRIMARY KEY,
  api_key_id uuid NOT NULL REFERENCES public.api_keys(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('access','refresh')),
  expires_at timestamptz NOT NULL,
  -- A refresh token that was swapped for a new one.
  replaced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_tokens_connection ON public.agent_tokens(api_key_id);
CREATE INDEX IF NOT EXISTS agent_tokens_expiry ON public.agent_tokens(expires_at);

ALTER TABLE public.agent_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_clients, public.agent_codes, public.agent_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.agent_clients, public.agent_codes, public.agent_tokens TO service_role;

-- Run daily. Apps can register freely, so ones nobody approved go after 90 days,
-- or sooner when there are more than 20,000 of them.
CREATE OR REPLACE FUNCTION public.clean_agent_records() RETURNS integer
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  total integer := 0;
  gone integer;
BEGIN
  DELETE FROM public.agent_tokens WHERE expires_at < now();
  GET DIAGNOSTICS gone = ROW_COUNT;
  total := total + gone;
  -- Kept a day longer, so a code used twice can still end what it opened.
  DELETE FROM public.agent_codes WHERE expires_at < now() - interval '1 day';
  GET DIAGNOSTICS gone = ROW_COUNT;
  total := total + gone;
  DELETE FROM public.agent_clients WHERE id IN (
    SELECT id FROM (
      SELECT c.id, c.last_used_at, row_number() OVER (ORDER BY c.last_used_at DESC) AS place
      FROM public.agent_clients c
      WHERE NOT EXISTS (SELECT 1 FROM public.api_keys k WHERE k.agent_client_id = c.id)
    ) unused
    WHERE last_used_at < now() - interval '90 days' OR place > 20000
  );
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN total + gone;
END $$;
REVOKE ALL ON FUNCTION public.clean_agent_records() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clean_agent_records() TO service_role;
COMMIT;
