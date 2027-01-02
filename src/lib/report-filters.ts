import type { Category, TransactionWithSplits } from "./types";

/** Match the merchant list's system-category filter before aggregating groups. */
export function merchantReportTransactionIds(
  transactions: Pick<TransactionWithSplits, "id" | "splits">[],
  categories: Pick<Category, "id" | "is_system">[],
  includeSystemCategories: boolean,
) {
  const systemIds = new Set(categories.filter(c => c.is_system).map(c => c.id));
  return transactions
    .filter(t => includeSystemCategories || !t.splits.some(s => systemIds.has(s.category_id)))
    .map(t => t.id);
}

/** Build the selected envelope's descriptions once, then check each merchant against them. */
export function merchantsForCategory<T extends { patterns: string[] }>(
  merchants: T[],
  transactions: Pick<TransactionWithSplits, "description" | "splits">[],
  selectedCategoryId?: number | null,
) {
  if (!selectedCategoryId || !merchants.length) return merchants;
  const descriptions = new Set<string>();
  for (const transaction of transactions) {
    if (transaction.splits.some((split) => split.category_id === selectedCategoryId)) {
      descriptions.add(transaction.description);
    }
  }
  return merchants.filter(({ patterns }) => patterns.some((pattern) => descriptions.has(pattern)));
}
