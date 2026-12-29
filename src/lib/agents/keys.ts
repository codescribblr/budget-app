import { findKey } from '@/lib/external-api/auth';
import { AGENT_KEY_PREFIX, generateApiKeySecret, getKeyPrefix, hashApiKey } from '@/lib/external-api/key-crypto';
import { accessOf, accessPermissions, InvalidApiKeyError, type AgentAccess } from '@/lib/external-api/scopes';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { openForAgent, setAgentBudgets, type AgentAccessGranted, type AgentBudget } from './budgets';

/*
 * Keys for AI apps that can't send a person here to sign in. One is made with a
 * single tap in Settings, opens /mcp only, and lasts a year. It starts with the
 * budget it was made in, and its owner can give it others.
 */
const KEY_DAYS = 365;

const BUDGET = 'id,name,owner_id,deleted_at';
const COLUMNS = `id,name,host:agent_host,key_prefix,created_at,last_used_at,expires_at,permissions,created_by,
  first:budget_accounts!api_keys_budget_account_id_fkey(${BUDGET}),extra:agent_extra_budgets(budget:budget_accounts(${BUDGET}))`.replace(/\s+/g, '');

/**
 * Picks out AI agents from other API keys, whether they signed in or were given a key.
 * For reads only: PostgREST refuses an `or` filter on an update.
 */
const AGENTS_ONLY = `agent_client_id.not.is.null,key_prefix.like.${AGENT_KEY_PREFIX}*`;

type BudgetRow = AgentBudget & { owner_id: string; deleted_at: string | null };
type Row = {
  id: string; name: string; host: string | null; key_prefix: string;
  created_at: string; last_used_at: string | null; expires_at: string | null; permissions: string[];
  created_by: string; first: BudgetRow; extra: { budget: BudgetRow }[];
};
export type AgentConnection = Omit<Row, 'key_prefix' | 'permissions' | 'created_by' | 'first' | 'extra'> & {
  has_key: boolean;
  access: AgentAccess;
  /** Every budget it can use, by name. */
  budgets: AgentBudget[];
};

const forOwner = ({ key_prefix, permissions, created_by, first, extra, ...row }: Row): AgentConnection => ({
  ...row,
  has_key: key_prefix.startsWith(AGENT_KEY_PREFIX),
  access: accessOf(permissions),
  budgets: [first, ...extra.map(({ budget }) => budget)]
    .filter(({ owner_id, deleted_at }) => owner_id === created_by && !deleted_at)
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name)),
});

/** An agent that is connected to this budget, whichever others it can use. */
async function connectedHere(budgetId: number, id: string): Promise<boolean> {
  const { data, error } = await createServiceRoleClient()
    .from('api_keys')
    .select('budget_account_id,extra:agent_extra_budgets(budget_account_id)')
    .eq('id', id)
    .or(AGENTS_ONLY)
    .is('revoked_at', null)
    .maybeSingle();
  if (error) throw error;
  return !!data && [data, ...data.extra].some((row) => row.budget_account_id === budgetId);
}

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
  const db = createServiceRoleClient();
  const also = await db.from('agent_extra_budgets').select('api_key_id').eq('budget_account_id', budgetId);
  if (also.error) throw also.error;
  const { data, error } = await db
    .from('api_keys')
    .select(COLUMNS)
    .or([`budget_account_id.eq.${budgetId}`, ...also.data.map(({ api_key_id }) => `id.eq.${api_key_id}`)].join(','))
    .or(AGENTS_ONLY)
    .is('revoked_at', null)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data as unknown as Row[]).map(forOwner);
}

/** Makes a read-only key. The secret is only ever returned here, because just its hash is kept. */
export async function createAgentKey(budgetId: number, userId: string, name: string) {
  const { secret, saved } = newKey();
  const { data, error } = await createServiceRoleClient()
    .from('api_keys')
    .insert({ ...saved, budget_account_id: budgetId, created_by: userId, name, permissions: accessPermissions('read') })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return { connection: forOwner(data as unknown as Row), secret };
}

/** Swaps in a new key for the same app, which keeps its access and its history. The old key stops working. */
export async function renewAgentKey(budgetId: number, userId: string, id: string) {
  if (!(await connectedHere(budgetId, id))) return null;
  const { secret, saved } = newKey();
  const { data, error } = await createServiceRoleClient()
    .from('api_keys')
    .update({ ...saved, created_by: userId, last_used_at: null, updated_at: new Date().toISOString() })
    .eq('id', id)
    .like('key_prefix', `${AGENT_KEY_PREFIX}%`)
    .is('revoked_at', null)
    .select(COLUMNS);
  if (error) throw error;
  return data.length ? { connection: forOwner(data[0] as unknown as Row), secret } : null;
}

/** Changes one agent that is connected to this budget. False when it isn't. */
async function changeAgent(budgetId: number, id: string, values: Record<string, unknown>): Promise<boolean> {
  if (!(await connectedHere(budgetId, id))) return false;
  const { data, error } = await createServiceRoleClient()
    .from('api_keys')
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq('id', id)
    .is('revoked_at', null)
    .select('id');
  if (error) throw error;
  return data.length > 0;
}

/** Sets what one agent can do, in every budget it uses. */
export const setAgentAccess = (budgetId: number, id: string, access: AgentAccess) => changeAgent(budgetId, id, { permissions: accessPermissions(access) });

/** Ends the whole connection. To take away one budget, set the others. */
export const disconnectAgent = (budgetId: number, id: string) => changeAgent(budgetId, id, { revoked_at: new Date().toISOString() });

/** Gives one agent these budgets and no others. */
export const chooseAgentBudgets = async (budgetId: number, userId: string, id: string, budgetIds: number[]) =>
  (await connectedHere(budgetId, id)) && setAgentBudgets(id, userId, budgetIds);

export async function authenticateAgentKey(token: string): Promise<AgentAccessGranted> {
  const key = await findKey(token, 'This key has expired. Get a new one in Jarback under Settings, AI agents.');
  const granted = await openForAgent(key);
  if (!granted) throw new InvalidApiKeyError('This key no longer opens a budget.');
  return granted;
}
