import { ExternalApiValidationError } from '@/lib/external-api/query-helpers';
import { cents } from '@/lib/new-look';
import type { BudgetReader } from './reads';

/** One change, as `change_budget_for_agent` (migration 188) takes it. */
export type Step =
  | { do: 'transaction'; id: number; patch: object }
  | { do: 'money'; command: object }
  | { do: 'record'; table: 'categories' | 'loans' | 'non_cash_assets' | 'goals' | 'income_streams'; id: number; patch: object }
  | { do: 'account'; kind: 'account' | 'card'; id: number; patch: object }
  | { do: 'goal' | 'envelope' | 'income'; values: object }
  | { do: 'import'; batchId: string; items: object[] }
  | { do: 'checks'; checks: object[] }
  | { do: 'upload'; upload: { rows: object[]; file: object; bring_back: number[] } };

type Versioned = { id: number; revision: string };

/** Which version of each record a change was based on, so newer edits are never overwritten. */
export const versions = (table: string, rows: Versioned[]) => Object.fromEntries(rows.map((row) => [`${table}:${row.id}`, row.revision]));

const EXPLAINED = new Set(['22023', 'P0001', '40001', '42501']);
const BAD_DETAILS = new Set(['22P02', '22003', '22007', '22008', '23502', '23503', '23505', '23514']);

/** Saves every step, or none of them. */
export async function saveChanges({ db, budgetId }: BudgetReader, steps: Step[], expected: Record<string, string>): Promise<any[]> {
  const { data, error } = await db.rpc('change_budget_for_agent', { p_budget: budgetId, p_steps: steps, p_expected: expected });
  if (error && EXPLAINED.has(error.code)) {
    throw new ExternalApiValidationError(/nothing was changed/i.test(error.message) ? error.message : `${error.message.replace(/\.?$/, '.')} Nothing was changed.`);
  }
  if (error && BAD_DETAILS.has(error.code)) {
    console.error('The database refused an agent change:', error);
    throw new ExternalApiValidationError('Check the amounts, dates and names, then try again. Nothing was changed.');
  }
  if (error) throw error;
  return data;
}

export async function rowsOf<T = any>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data as T[]) ?? [];
}

export const money = (value: unknown) => cents(Number(value) || 0) / 100;
export const sameMoney = (a: unknown, b: unknown) => cents(Number(a) || 0) === cents(Number(b) || 0);
export const refuse = (message: string): never => {
  throw new ExternalApiValidationError(`${message} Nothing was changed.`);
};
/** A refusal that also says how each thing that was sent went. */
export class RefusedWithResults extends ExternalApiValidationError {
  constructor(message: string, readonly results: object) {
    super(`${message} Nothing was changed.`);
  }
}
export const refuseWith = (message: string, results: object): never => {
  throw new RefusedWithResults(message, results);
};
export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
export const list = (names: string[], most = 40) => names.slice(0, most).map((name) => `"${name}"`).join(', ') + (names.length > most ? ', and more' : '');

/**
 * The one record with this name. Reading can guess from part of a name, but a
 * change needs the whole one.
 */
export function pick<T extends { name: string }>(items: T[], name: string, what: string): T {
  const wanted = name.trim().toLowerCase();
  const found = items.filter((item) => item.name.trim().toLowerCase() === wanted);
  if (found.length === 1) return found[0];
  if (found.length) return refuse(`More than one ${what} is named "${name}". Ask the person to rename one of them.`);
  const near = items.filter((item) => wanted && item.name.toLowerCase().includes(wanted));
  return refuse(`No ${what} is named "${name}". Use the exact name: ${list((near.length ? near : items).map((item) => item.name), 60) || 'there are none yet'}.`);
}

export function noRepeats(names: string[], what: string) {
  const seen = new Set<string>();
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (seen.has(key)) refuse(`"${name}" is listed twice. Send each ${what} once.`);
    seen.add(key);
  }
}

export interface Envelope extends Versioned {
  name: string;
  current_balance: number;
  monthly_amount: number;
  category_type: string | null;
  is_system: boolean;
  is_buffer: boolean | null;
  is_goal: boolean;
  is_archived: boolean;
}
export const loadEnvelopes = ({ db, budgetId }: BudgetReader) =>
  rowsOf<Envelope>(
    db
      .from('categories')
      .select('id,revision,name,current_balance,monthly_amount,category_type,is_system,is_buffer,is_goal,is_archived')
      .eq('account_id', budgetId)
      .order('sort_order')
  );
/** Envelopes that hold money: not the app's own, such as Transfer, and not archived. */
export const holdsMoney = (envelope: Envelope) => !envelope.is_system && !envelope.is_buffer && !envelope.is_archived;
/** What a purchase can go to. The app's own envelopes, such as Transfer, count too. */
export const takesTransactions = (envelope: Envelope) => !envelope.is_buffer && !envelope.is_archived;

export interface Source { id: number; name: string; kind: 'account' | 'card' }
export async function loadPlaces({ db, budgetId }: BudgetReader): Promise<Source[]> {
  const [accounts, cards] = await Promise.all([
    rowsOf(db.from('accounts').select('id,name').eq('account_id', budgetId).order('sort_order')),
    rowsOf(db.from('credit_cards').select('id,name').eq('account_id', budgetId).order('sort_order')),
  ]);
  return [...accounts.map((row) => ({ ...row, kind: 'account' as const })), ...cards.map((row) => ({ ...row, kind: 'card' as const }))];
}
export const placeColumns = (place: Source | undefined) => ({
  account_id: place?.kind === 'account' ? place.id : null,
  credit_card_id: place?.kind === 'card' ? place.id : null,
});

/** The envelope amounts for one transaction, from either a single envelope or a full list of splits. */
export function splitsFor(
  input: { envelope?: string; splits?: { envelope: string; amount: number }[] },
  total: number,
  envelopes: Envelope[],
  label: string
) {
  const choices = envelopes.filter(takesTransactions);
  if (input.envelope && input.splits) refuse(`Send either envelope or splits for ${label}, not both.`);
  if (input.envelope) return [{ category_id: pick(choices, input.envelope, 'envelope').id, amount: money(total) }];
  if (!input.splits) return undefined;
  noRepeats(input.splits.map((split) => split.envelope), 'envelope');
  if (input.splits.reduce((sum, split) => sum + cents(split.amount), 0) !== cents(total)) {
    refuse(`The splits for ${label} must add up to ${money(total).toFixed(2)}.`);
  }
  return input.splits.map((split) => ({ category_id: pick(choices, split.envelope, 'envelope').id, amount: money(split.amount) }));
}
