import { randomUUID } from 'node:crypto';
import { runWithAgentAction } from '@/lib/external-api-overrides';
import { mapExternalApiErrorToBody, mapExternalApiErrorToStatus } from '@/lib/external-api/errors';
import { ExternalApiValidationError } from '@/lib/external-api/query-helpers';
import type { ExternalApiContext } from '@/lib/external-api/types';
import { createServiceRoleClient } from '@/lib/supabase/server';

/** Long text, such as a whole statement, is cut short. What it changed is recorded in full. */
const shorten = (_key: string, value: unknown) =>
  typeof value === 'string' && value.length > 500 ? `${value.slice(0, 500)}… (${value.length.toLocaleString('en-US')} characters)` : value;

function asRecorded(request: object): object {
  const text = JSON.stringify(request, shorten);
  return text.length > 200_000 ? { beginning: `${text.slice(0, 5000)}…`, characters: text.length } : JSON.parse(text);
}

/**
 * Runs something that may change the budget as one recorded action. The database
 * refuses to start it when it can't be recorded, and adds what each change was
 * before and after (migration 179). `describe` says how it went, for the owner.
 */
export async function recordAction<T>(
  context: ExternalApiContext,
  tool: string,
  request: object,
  run: () => Promise<T>,
  describe: (result: T) => { done: boolean; text: string | null }
): Promise<T> {
  return runWithAgentAction(randomUUID(), async () => {
    const db = createServiceRoleClient();
    const started = await db.rpc('start_agent_action', {
      p_budget: context.budgetAccountId,
      p_key: context.apiKeyId,
      p_tool: tool,
      p_request: asRecorded(request),
    });
    if (started.error?.code === '42501') throw new ExternalApiValidationError(started.error.message);
    if (started.error) throw started.error;
    const finish = async (done: boolean, text: string | null) => {
      const { error } = await db.rpc('finish_agent_action', { p_done: done, p_result: text });
      // Its changes are already recorded. It only stays marked as unfinished.
      if (error) console.error('Error finishing an agent action:', error);
    };
    try {
      const result = await run();
      const { done, text } = describe(result);
      await finish(done, text);
      return result;
    } catch (error) {
      await finish(false, mapExternalApiErrorToStatus(error) === 500 ? 'Something went wrong in Jarback.' : mapExternalApiErrorToBody(error).error.message);
      throw error;
    }
  });
}
