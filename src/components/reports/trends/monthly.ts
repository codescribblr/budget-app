import type { Category, TransactionWithSplits } from '@/lib/types';

const formatter = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });

export function monthLabel(monthKey: string) {
  const [year, month] = monthKey.split('-').map(Number);
  return formatter.format(new Date(year, month - 1));
}

export interface SpendingMonth {
  month: string;
  monthKey: string;
  total: number;
  totalTransactions: number;
  categorizedTransactions: number;
  uncategorizedTransactions: number;
  systemTransactions: number;
}

/** The monthly, budget and daily-rate charts all use the same spending and refund totals. */
export function monthlySpending(
  transactions: Pick<TransactionWithSplits, 'transaction_type' | 'date' | 'splits'>[],
  categories: Pick<Category, 'id' | 'is_system' | 'is_buffer'>[],
) {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const months = new Map<string, SpendingMonth>();
  for (const transaction of transactions) {
    const monthKey = transaction.date.slice(0, 7);
    let month = months.get(monthKey);
    if (!month) {
      month = {
        month: monthLabel(monthKey), monthKey, total: 0, totalTransactions: 0,
        categorizedTransactions: 0, uncategorizedTransactions: 0, systemTransactions: 0,
      };
      months.set(monthKey, month);
    }

    let categorized = false, missing = false, total = 0;
    for (const split of transaction.splits) {
      const category = byId.get(split.category_id);
      if (!category) missing = true;
      else if (!category.is_system && !category.is_buffer) {
        categorized = true;
        total += transaction.transaction_type === 'expense' ? split.amount : -split.amount;
      }
    }
    month.total += total;
    if (categorized) month.categorizedTransactions++;
    else if (missing) month.uncategorizedTransactions++;
    else month.systemTransactions++;
    if (categorized || missing) month.totalTransactions++;
  }
  return [...months.values()].sort((a, b) => a.monthKey.localeCompare(b.monthKey));
}
