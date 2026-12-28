import { saveChanges } from '@/lib/agents/changes';
import { cents } from '@/lib/new-look';
import { ExternalApiValidationError, getExternalDb } from './query-helpers';
import type { ExternalApiContext } from './types';

/** A positive amount in whole cents, or a refusal. */
export function parseMoney(value: unknown, refusal: string): number {
  const amount = cents(Number(value)) / 100;
  if (!(amount > 0)) throw new ExternalApiValidationError(refusal);
  return amount;
}

/** Runs the app's own money command (run_envelope_command), which checks the balance and changes it in the same step. */
export async function moveMoney(context: ExternalApiContext, command: { kind: 'allocate' | 'buffer-add' | 'buffer-release' } & Record<string, unknown>) {
  const [saved] = await saveChanges({ db: getExternalDb(), budgetId: context.budgetAccountId }, [{ do: 'money', command }], {});
  return saved.result;
}
