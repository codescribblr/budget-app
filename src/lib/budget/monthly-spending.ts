import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllPages } from '@/lib/supabase/fetch-all-pages';

/**
 * Compute spending per category for a calendar month.
 * Expenses add to spending; income subtracts (refunds, etc.).
 */
export async function computeMonthlySpendingByCategory(
  supabase: SupabaseClient,
  budgetAccountId: number,
  year: number,
  monthIndex0: number
): Promise<Record<number, number>> {
  const month = String(monthIndex0 + 1).padStart(2, '0');
  const startDate = `${year}-${month}-01`;
  const lastDay = new Date(year, monthIndex0 + 1, 0).getDate();
  const endDate = `${year}-${month}-${String(lastDay).padStart(2, '0')}`;

  return spendingForRange(supabase, budgetAccountId, startDate, endDate, 'expense');
}

/** Join each transaction to its splits in one read per page. Legacy transactions
 * without a type count as expenses in monthly views and are ignored in YTD. */
export async function spendingForRange(
  supabase: SupabaseClient,
  budgetAccountId: number,
  startDate: string,
  endDate: string,
  missingType: 'expense' | null,
): Promise<Record<number, number>> {
  const transactions = await fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from('transactions')
      .select('transaction_type, splits:transaction_splits(category_id, amount)')
      .eq('budget_account_id', budgetAccountId)
      .gte('date', startDate)
      .lte('date', endDate)
      .order('id', { ascending: true })
      .range(from, to);
    if (error) throw error;
    return data ?? [];
  });

  const spending: Record<number, number> = {};
  for (const transaction of transactions) {
    const type = transaction.transaction_type || missingType;
    for (const split of transaction.splits ?? []) {
      const id = split.category_id;
      spending[id] ??= 0;
      if (type === 'expense') spending[id] += Number(split.amount);
      else if (type === 'income') spending[id] -= Number(split.amount);
    }
  }
  return spending;
}

export function getCurrentMonthKey(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}
