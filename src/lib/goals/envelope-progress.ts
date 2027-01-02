import type { GoalPurpose } from '@/lib/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildEnvelopeGoalBreakdown,
  goalEnvelopeProgress,
  type EnvelopeGoalBreakdown,
  type EnvelopeGoalTransactionRow,
} from '@/lib/goals/calculations';
import { nextStableSplitRange, SPLIT_PAGE_SIZE } from '@/lib/goals/stable-range';

function splitSpending(amount: number, transactionType?: string | null) {
  const type = transactionType || 'expense';
  if (type === 'expense') return amount;
  if (type === 'income') return -amount;
  return 0;
}

/**
 * Net spending still assigned to the given categories.
 * Expenses add; income (refunds) subtracts. Transfers are not transactions
 * and are not included.
 */
export async function sumCategorizedSpendingByCategory(
  supabase: SupabaseClient,
  categoryIds: number[],
  budgetAccountId?: number
): Promise<Record<number, number>> {
  const totals: Record<number, number> = {};
  for (const id of categoryIds) {
    totals[id] = 0;
  }
  if (categoryIds.length === 0) {
    return totals;
  }

  let from = 0;
  while (true) {
    let query = supabase
      .from('transaction_splits')
      .select('category_id, amount, transactions!inner(transaction_type, budget_account_id)')
      .in('category_id', categoryIds);

    if (budgetAccountId) {
      query = query.eq('transactions.budget_account_id', budgetAccountId);
    }

    const page = nextStableSplitRange(from);
    const { data, error } = await query
      .order(page.orderColumn, { ascending: page.ascending })
      .range(page.from, page.to);

    if (error) throw error;

    const rows = data || [];
    for (const row of rows) {
      const categoryId = Number(row.category_id);
      const amount = Number(row.amount) || 0;
      const related = row.transactions as { transaction_type?: string } | { transaction_type?: string }[] | null;
      const transactionType = Array.isArray(related)
        ? related[0]?.transaction_type
        : related?.transaction_type;
      totals[categoryId] = (totals[categoryId] || 0) + splitSpending(amount, transactionType);
    }

    if (rows.length < SPLIT_PAGE_SIZE) {
      break;
    }
    from += SPLIT_PAGE_SIZE;
  }

  return totals;
}

export function applyEnvelopeGoalProgress(
  envelopeBalance: number,
  spendingByCategory: Record<number, number>,
  categoryId: number | null | undefined,
  purpose?: GoalPurpose | null
): number {
  if (!categoryId) {
    return goalEnvelopeProgress(envelopeBalance, 0, purpose);
  }
  return goalEnvelopeProgress(envelopeBalance, spendingByCategory[categoryId] || 0, purpose);
}

/** Compute the unrounded ledger sum and the dated breakdown from the same
 * ordered splits. The breakdown rounds to cents after sorting by date. */
export async function getEnvelopeGoalDetails(
  supabase: SupabaseClient,
  categoryId: number | null | undefined,
  envelopeBalance: number,
  budgetAccountId?: number
): Promise<{ breakdown: EnvelopeGoalBreakdown; spending: number }> {
  if (!categoryId) {
    return { breakdown: buildEnvelopeGoalBreakdown(envelopeBalance, []), spending: 0 };
  }

  const transactions: EnvelopeGoalTransactionRow[] = [];
  let spending = 0;
  let from = 0;
  while (true) {
    let query = supabase
      .from('transaction_splits')
      .select('amount, transaction_id, transactions!inner(id, date, description, transaction_type, budget_account_id)')
      .eq('category_id', categoryId);

    if (budgetAccountId) {
      query = query.eq('transactions.budget_account_id', budgetAccountId);
    }

    const page = nextStableSplitRange(from);
    const { data, error } = await query
      .order(page.orderColumn, { ascending: page.ascending })
      .range(page.from, page.to);
    if (error) throw error;

    const rows = data || [];
    for (const row of rows) {
      const related = row.transactions as
        | { id?: number; date?: string; description?: string; transaction_type?: string }
        | { id?: number; date?: string; description?: string; transaction_type?: string }[]
        | null;
      const tx = Array.isArray(related) ? related[0] : related;
      const amount = Number(row.amount) || 0;
      spending += splitSpending(amount, tx?.transaction_type);
      transactions.push({
        date: tx?.date || null,
        description: tx?.description || 'Transaction',
        amount,
        transaction_id: Number(tx?.id || row.transaction_id),
        transaction_type: tx?.transaction_type || 'expense',
      });
    }

    if (rows.length < SPLIT_PAGE_SIZE) {
      break;
    }
    from += SPLIT_PAGE_SIZE;
  }

  return { breakdown: buildEnvelopeGoalBreakdown(envelopeBalance, transactions), spending };
}
