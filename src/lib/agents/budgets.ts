import { contextForKey } from '@/lib/external-api/auth';
import type { ApiKeyRecord, ExternalApiContext } from '@/lib/external-api/types';
import { createServiceRoleClient } from '@/lib/supabase/server';

/** One of the budgets a connection may use. Its owner has no two with the same name. */
export interface AgentBudget {
  id: number;
  name: string;
}

/** Who is asking, and every budget they may ask about. */
export interface AgentAccessGranted {
  context: ExternalApiContext;
  budgets: AgentBudget[];
}

/**
 * What an AI app may open right now. Null when nothing is left: the person who approved it has to
 * still own a budget, and one they deleted doesn't count.
 */
export async function openForAgent(connection: ApiKeyRecord): Promise<AgentAccessGranted | null> {
  const { data, error } = await createServiceRoleClient().rpc('agent_budgets', { p_key: connection.id });
  if (error) throw error;
  const budgets = data as AgentBudget[];
  if (!budgets.length) return null;
  // Premium belongs to the person, and they own all of these, so asking about one is enough.
  return { context: await contextForKey({ ...connection, budget_account_id: budgets[0].id }), budgets };
}

/** Sets every budget a connection covers. False when it isn't this person's, or one of the budgets isn't. */
export async function setAgentBudgets(id: string, ownerId: string, budgetIds: number[]): Promise<boolean> {
  const { data, error } = await createServiceRoleClient().rpc('set_agent_budgets', { p_key: id, p_owner: ownerId, p_budgets: budgetIds });
  if (error) throw error;
  return data;
}

/** "Personal" and "Rentals", quoted so a name with a comma in it still reads as one. */
export const quotedNames = (budgets: AgentBudget[], between: 'and' | 'or') => new Intl.ListFormat('en-US', { type: between === 'and' ? 'conjunction' : 'disjunction' }).format(budgets.map(({ name }) => JSON.stringify(name)));
