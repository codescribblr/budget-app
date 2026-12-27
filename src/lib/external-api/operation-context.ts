import { createServiceRoleClient } from '@/lib/supabase/server';
import { runWithExternalApiOverride } from '@/lib/external-api-overrides';
import type { ExternalApiContext } from './types';

/** Runs existing signed-in queries as this key's owner, on this key's budget only. */
export function runWithExternalApiContext<T>(
  context: ExternalApiContext,
  fn: () => Promise<T>
): Promise<T> {
  return runWithExternalApiOverride(
    {
      auth: { userId: context.createdBy, supabase: createServiceRoleClient() },
      accountId: context.budgetAccountId,
    },
    fn
  );
}
