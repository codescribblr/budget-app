import { contextForKey, findKey } from '@/lib/external-api/auth';
import { AGENT_KEY_PREFIX, generateApiKeySecret, getKeyPrefix, hashApiKey } from '@/lib/external-api/key-crypto';
import { canWrite, InvalidApiKeyError, presetPermissions } from '@/lib/external-api/scopes';
import type { ExternalApiContext } from '@/lib/external-api/types';
import { createServiceRoleClient } from '@/lib/supabase/server';

/*
 * Keys for AI apps that can't send a person here to sign in. One is made with a
 * single tap in Settings, opens one budget at /mcp, and lasts a year.
 */
const KEY_DAYS = 365;

const COLUMNS = 'id,name,host:agent_host,key_prefix,created_at,last_used_at,expires_at,permissions';

/**
 * Picks out AI agents from other API keys, whether they signed in or were given a key.
 * For reads only: PostgREST refuses an `or` filter on an update.
 */
const AGENTS_ONLY = `agent_client_id.not.is.null,key_prefix.like.${AGENT_KEY_PREFIX}*`;

type Row = {
  id: string; name: string; host: string | null; key_prefix: string;
  created_at: string; last_used_at: string | null; expires_at: string | null; permissions: string[];
};
export type AgentConnection = Omit<Row, 'key_prefix' | 'permissions'> & { has_key: boolean; can_write: boolean };

const forOwner = ({ key_prefix, permissions, ...row }: Row): AgentConnection => ({
  ...row,
  has_key: key_prefix.startsWith(AGENT_KEY_PREFIX),
  can_write: canWrite(permissions),
});

function newKey() {
  const secret = generateApiKeySecret(AGENT_KEY_PREFIX);
  return {
    secret,
    saved: {
      key_prefix: getKeyPrefix(secret),
      key_hash: hashApiKey(secret),
      expires_at: new Date(Date.now() + KEY_DAYS * 86_400_000).toISOString(),
    },
  };
}

/** Every AI agent connected to a budget, newest first. An expired key stays listed so it can be replaced. */
export async function listAgents(budgetId: number): Promise<AgentConnection[]> {
  const { data, error } = await createServiceRoleClient()
    .from('api_keys')
    .select(COLUMNS)
    .eq('budget_account_id', budgetId)
    .or(AGENTS_ONLY)
    .is('revoked_at', null)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data as Row[]).map(forOwner);
}

/** Makes a read-only key. The secret is only ever returned here, because just its hash is kept. */
export async function createAgentKey(budgetId: number, userId: string, name: string) {
  const { secret, saved } = newKey();
  const { data, error } = await createServiceRoleClient()
    .from('api_keys')
    .insert({ ...saved, budget_account_id: budgetId, created_by: userId, name, permissions: presetPermissions('read_only_assistant') })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return { connection: forOwner(data as Row), secret };
}

/** Swaps in a new key for the same app, which keeps its access and its history. The old key stops working. */
export async function renewAgentKey(budgetId: number, userId: string, id: string) {
  const { secret, saved } = newKey();
  const { data, error } = await createServiceRoleClient()
    .from('api_keys')
    .update({ ...saved, created_by: userId, last_used_at: null, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('budget_account_id', budgetId)
    .like('key_prefix', `${AGENT_KEY_PREFIX}%`)
    .is('revoked_at', null)
    .select(COLUMNS);
  if (error) throw error;
  return data.length ? { connection: forOwner(data[0] as Row), secret } : null;
}

/** Switches one agent between read-only and read and write. False when it isn't connected to this budget. */
export async function setAgentAccess(budgetId: number, id: string, write: boolean): Promise<boolean> {
  const db = createServiceRoleClient();
  const { data: agent, error: missing } = await db
    .from('api_keys')
    .select('id')
    .eq('id', id)
    .eq('budget_account_id', budgetId)
    .or(AGENTS_ONLY)
    .maybeSingle();
  if (missing) throw missing;
  if (!agent) return false;
  const { data, error } = await db
    .from('api_keys')
    .update({ permissions: presetPermissions(write ? 'read_write_assistant' : 'read_only_assistant'), updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('budget_account_id', budgetId)
    .is('revoked_at', null)
    .select('id');
  if (error) throw error;
  return data.length > 0;
}

export async function authenticateAgentKey(token: string): Promise<ExternalApiContext> {
  const key = await findKey(token, 'This key has expired. Get a new one in Jarback under Settings, AI agents.');
  const { data: budget, error } = await createServiceRoleClient()
    .from('budget_accounts')
    .select('owner_id,deleted_at')
    .eq('id', key.budget_account_id)
    .maybeSingle();
  if (error) throw error;
  // The person who made this key must still own the budget.
  if (!budget || budget.deleted_at || budget.owner_id !== key.created_by) {
    throw new InvalidApiKeyError('This key no longer opens a budget.');
  }
  return contextForKey(key);
}
