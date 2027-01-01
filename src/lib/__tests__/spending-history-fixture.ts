import { buildLedger, type LedgerCategory, type LedgerTransaction } from "../spending-history/ledger";

/** Small made-up budgets for the tests here. */
let next = 1;
export const bought = (date: string, amount: number, category: number | null, merchant = "Shop", more: Partial<LedgerTransaction> = {}): LedgerTransaction => ({
  id: next++, date, total_amount: amount, transaction_type: "expense", merchant_name: merchant, merchant_group_id: null, merchant_override_id: null,
  splits: category === null ? [] : [{ category_id: category, amount }], ...more,
});
export const refunded = (date: string, amount: number, category: number | null, merchant = "Shop") => bought(date, amount, category, merchant, { transaction_type: "income" });

export const category = (id: number, name: string, monthly = 0, more: Partial<LedgerCategory> = {}): LedgerCategory => ({
  id, name, monthly_amount: monthly, current_balance: 0, category_type: "monthly_expense", created_at: "2024-01-01T00:00:00Z", ...more,
});

export function ledgerOf(transactions: LedgerTransaction[], categories: LedgerCategory[], asOf: string, complete = 24) {
  const first = transactions.map((t) => t.date).sort()[0] ?? null;
  return buildLedger({ budgetId: 7, asOf, complete, first, transactions, categories });
}

/** Every month between two, as YYYY-MM. */
export function monthsBetween(from: string, to: string) {
  const months: string[] = [];
  for (let [y, m] = from.split("-").map(Number); ; m === 12 ? (y++, (m = 1)) : m++) {
    const month = `${y}-${String(m).padStart(2, "0")}`;
    if (month > to) return months;
    months.push(month);
  }
}
/** One purchase on the first and one on the 28th of every month, so each month looks finished. */
export const steady = (from: string, to: string, amount: number, id: number | null, merchant?: string) =>
  monthsBetween(from, to).flatMap((month) => [bought(`${month}-01`, amount / 2, id, merchant), bought(`${month}-28`, amount / 2, id, merchant)]);
