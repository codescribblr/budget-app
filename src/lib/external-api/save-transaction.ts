import { splitRowsDiffer } from '@/lib/category-transaction-edits';
import { transactionRefusal } from '@/lib/guarded-transaction-route';
import { cents } from '@/lib/new-look';
import { parseCategoryId, parsePositiveAmount, parseSplits, type ExternalSplitInsert } from './create-transaction';
import {
  BANK_ROW_LINKS,
  ExternalApiValidationError,
  getExternalDb,
  requireOwnIds,
  requireOwnLinks,
} from './query-helpers';
import { InvalidApiKeyError } from './scopes';
import type { ExternalApiContext } from './types';

type Patch = Record<string, unknown> & { splits?: ExternalSplitInsert[] };
type Saved = { status: 'saved'; record: { id: number } } | { status: 'missing' | 'conflict' };

export interface CurrentTransaction {
  revision: string;
  total_amount: number;
  transaction_splits: ExternalSplitInsert[];
}

const COLUMNS = new Set([
  'date', 'description', 'transaction_type', 'is_historical', 'merchant_group_id', 'merchant_override_id', 'account_id', 'credit_card_id',
]);

/** Works out which columns and envelope amounts a PATCH asks to change. */
export function buildExternalTransactionUpdate(body: Record<string, unknown>, current: CurrentTransaction): Patch {
  const {
    amount: newAmount, total_amount: newTotal = newAmount, category_id: envelope, splits,
    // A caller can send a whole transaction back. These are never theirs to change.
    id: _id, budget_account_id: _budget, user_id: _user, created_at: _created, updated_at: _updated, revision: _revision, transaction_splits: _splits,
    ...patch
  } = body;
  const unknown = Object.keys(patch).filter((column) => !COLUMNS.has(column));
  if (unknown.length) throw new ExternalApiValidationError(`A transaction has no ${unknown.join(' or ')} to change`);

  const saveSplits = (next: ExternalSplitInsert[]): Patch =>
    splitRowsDiffer(current.transaction_splits, next) ? { ...patch, splits: next } : patch;
  if (splits !== undefined) {
    if (!Array.isArray(splits)) throw new ExternalApiValidationError('splits must be a list');
    return saveSplits(parseSplits(splits));
  }
  if (envelope === undefined && newTotal === undefined) return patch;

  const total = newTotal === undefined ? Number(current.total_amount) : parsePositiveAmount(newTotal, 'amount');
  const held = current.transaction_splits;
  if (held.length > 1) {
    const unchanged = envelope === undefined && held.reduce((sum, split) => sum + cents(split.amount), 0) === cents(total);
    if (unchanged) return patch;
    throw new ExternalApiValidationError('This transaction is split between envelopes. Send splits with every part');
  }
  const only = envelope === undefined ? held[0]?.category_id : envelope;
  if (only == null) return { ...saveSplits([]), total_amount: total };
  return saveSplits([{ category_id: parseCategoryId(only, 'category_id'), amount: total }]);
}

/** Runs the app's own transaction command, which moves the money in the envelopes in the same step. */
async function save(context: ExternalApiContext, id: number | null, revision: string | null, patch: Patch | null): Promise<Saved> {
  if (patch) {
    await Promise.all([
      requireOwnLinks(context.budgetAccountId, patch, BANK_ROW_LINKS),
      requireOwnIds(context.budgetAccountId, 'categories', (patch.splits ?? []).map((split) => split.category_id), 'category_id'),
    ]);
  }
  const { data, error } = await getExternalDb().rpc('save_transaction_for_key', {
    p_budget: context.budgetAccountId,
    p_id: id,
    p_revision: revision,
    p_patch: patch ?? {},
    p_delete: !patch,
  });
  if (error?.code === '42501') throw new InvalidApiKeyError(error.message);
  const refusal = error && transactionRefusal(error);
  if (refusal) throw new ExternalApiValidationError(refusal);
  if (error) throw error;
  return data;
}

export async function createExternalTransaction(context: ExternalApiContext, patch: Patch): Promise<number> {
  const saved = await save(context, null, null, patch);
  if (saved.status !== 'saved') throw new Error(`A new transaction came back as ${saved.status}`);
  return saved.record.id;
}

/** Changes a transaction, or deletes it when `plan` answers null. False when this budget has no such transaction. */
export async function changeExternalTransaction(
  context: ExternalApiContext,
  id: number,
  plan: (current: CurrentTransaction) => Patch | null
): Promise<boolean> {
  // Someone else can save it after we look. Then look again, so the plan fits what is there now.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: current, error } = await getExternalDb()
      .from('transactions')
      .select('revision, total_amount, transaction_splits(category_id, amount)')
      .eq('id', id)
      .eq('budget_account_id', context.budgetAccountId)
      .maybeSingle();
    if (error) throw error;
    if (!current) return false;
    const { status } = await save(context, id, current.revision, plan(current));
    if (status !== 'conflict') return status === 'saved';
  }
  throw new ExternalApiValidationError('This transaction is being changed somewhere else. Nothing was saved, so try again');
}
