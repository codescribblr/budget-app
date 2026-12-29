import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getActiveAccountId } from './account-context';
import { scheduleCategoryOverBudgetCheck } from './budget/budget-alert-check';
import { splitRowsDiffer, splitsAffectEnvelopesDifferently, type CategorySplitAmount } from './category-transaction-edits';
import { getOrCreateMerchantGroup } from './db/merchant-groups';
import { saveTransactionCommand, TransactionRefusedError } from './guarded-transaction-route';
import { cents } from './new-look';
import { splitsToSave } from './split-tags';
import { getAuthenticatedUser, getTransactionById } from './supabase-queries';
import type { CreateTransactionRequest, TransactionWithSplits, UpdateTransactionRequest } from './types';

export interface CurrentTransaction {
  revision: string;
  total_amount: number;
  transaction_type: 'income' | 'expense';
  transaction_splits: (CategorySplitAmount & { tag_ids: number[] })[];
}

/**
 * Changes the newest version of a transaction, for callers that can't say which
 * version they saw. If someone else saves it after we look, we look again, so the
 * change is always worked out from what is there now.
 */
export async function changeNewest(
  db: SupabaseClient,
  budgetId: number,
  id: number,
  change: (current: CurrentTransaction) => Promise<{ status: 'saved' | 'missing' | 'conflict' }>
): Promise<'saved' | 'missing' | 'busy'> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: current, error } = await db
      .from('transactions')
      .select('revision, total_amount, transaction_type, transaction_splits(id, category_id, amount), transaction_tags(split_id, tag_id)')
      .eq('id', id)
      .eq('budget_account_id', budgetId)
      .maybeSingle();
    if (error) throw error;
    if (!current) return 'missing';
    const { revision, total_amount, transaction_type } = current;
    const { status } = await change({ revision, total_amount, transaction_type, transaction_splits: splitsToSave(current) });
    if (status !== 'conflict') return status;
  }
  return 'busy';
}

// What the classic screens use. The new ones send the version they saw to
// guardedTransactionUpdate instead, so they can show what changed elsewhere.

async function changeAsSignedIn(budgetId: number, id: number, change: Parameters<typeof changeNewest>[3]): Promise<boolean> {
  const { supabase } = await getAuthenticatedUser();
  const outcome = await changeNewest(supabase, budgetId, id, change);
  if (outcome === 'busy') {
    throw new TransactionRefusedError('This transaction is being changed somewhere else. Nothing was saved, so try again.', 409);
  }
  return outcome === 'saved';
}

async function activeBudget(): Promise<number> {
  const budgetId = await getActiveAccountId();
  if (!budgetId) throw new Error('No budget is open');
  return budgetId;
}

const toCents = (splits: CategorySplitAmount[]) =>
  splits.map(({ category_id, amount, tag_ids }) => ({ category_id, amount: cents(Math.abs(amount || 0)) / 100, ...(tag_ids && { tag_ids }) }));

export async function createTransaction(data: CreateTransactionRequest): Promise<TransactionWithSplits> {
  const budgetId = await activeBudget();
  let merchantGroupId: number | null = null;
  try {
    merchantGroupId = (await getOrCreateMerchantGroup(data.description, true)).group?.id ?? null;
  } catch (error) {
    // The transaction matters more than which merchant it is filed under.
    console.error('Error auto-assigning merchant group:', error);
  }

  const splits = toCents(data.splits);
  const { record } = await saveTransactionCommand({
    budgetId,
    id: null,
    revision: null,
    operationId: randomUUID(),
    patch: {
      date: data.date,
      description: data.description,
      transaction_type: data.transaction_type || 'expense',
      is_historical: data.is_historical || false,
      merchant_group_id: merchantGroupId,
      account_id: data.account_id || null,
      credit_card_id: data.credit_card_id || null,
      tag_ids: data.tag_ids ?? [],
      splits,
    },
  });
  if (!record.is_historical) scheduleCategoryOverBudgetCheck(budgetId, splits.map((split) => split.category_id));

  const result = await getTransactionById(record.id);
  if (!result) throw new Error('Failed to retrieve created transaction');
  return result;
}

/** Changes only what `change` names. Null when this budget has no such transaction. */
export async function updateTransaction(
  id: number,
  change: UpdateTransactionRequest | ((current: CurrentTransaction) => UpdateTransactionRequest)
): Promise<TransactionWithSplits | null> {
  const budgetId = await activeBudget();
  const found = await changeAsSignedIn(budgetId, id, async (current) => {
    const data = typeof change === 'function' ? change(current) : change;
    const splits = data.splits && toCents(data.splits);
    const saved = await saveTransactionCommand({
      budgetId,
      id,
      revision: current.revision,
      operationId: null,
      patch: {
        date: data.date ?? undefined,
        description: data.description ?? undefined,
        transaction_type: data.transaction_type ?? undefined,
        merchant_group_id: data.merchant_group_id,
        merchant_override_id: data.merchant_override_id,
        account_id: data.account_id,
        credit_card_id: data.credit_card_id,
        tag_ids: data.tag_ids,
        splits: splits && splitRowsDiffer(current.transaction_splits, splits) ? splits : undefined,
      },
    });
    if (saved.status !== 'saved' || saved.record.is_historical) return saved;
    const now = saved.record as { transaction_type: 'income' | 'expense'; splits: CategorySplitAmount[] };
    if (splitsAffectEnvelopesDifferently(current.transaction_splits, now.splits, current.transaction_type, now.transaction_type)) {
      scheduleCategoryOverBudgetCheck(budgetId, [...new Set([...current.transaction_splits, ...now.splits].map((split) => split.category_id))]);
    }
    return saved;
  });
  return found ? getTransactionById(id) : null;
}

/** False when it was already gone. */
export async function deleteTransaction(id: number): Promise<boolean> {
  const budgetId = await activeBudget();
  return changeAsSignedIn(budgetId, id, ({ revision }) =>
    saveTransactionCommand({ budgetId, id, revision, patch: {}, remove: true, operationId: null })
  );
}
