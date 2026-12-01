import { cents, ordinaryEnvelopes } from "./new-look";
import { calculateMedian } from "./recurring-transactions/utils/stats";
import { hasPayrollKeyword } from "./recurring-transactions/classification/text-utils";
import type { Category } from "./types";

export interface ActivityTransaction {
  date: string;
  description: string;
  total_amount: number;
  transaction_type: string | null;
  account_id: number | null;
  credit_card_id: number | null;
  splits: {
    category_id: number;
    amount: number;
    categories: { name: string } | null;
  }[];
}

interface ExpectedSpending {
  purchasesLeft: number;
  amount: number;
}

export interface DashboardActivity {
  accountCounts: Record<string, number>;
  paycheckDate: string | null;
  expectedSpending: Record<number, ExpectedSpending>;
}

function looksLikePaycheck(row: ActivityTransaction) {
  if (row.credit_card_id != null || row.total_amount <= 0) return false;
  const text = [
    row.description,
    ...row.splits.map((split) => split.categories?.name),
  ].join(" ");
  if (
    /\b(refunds?|reversals?|reversed|transfers?|reimbursements?)\b/i.test(text)
  )
    return false;
  return hasPayrollKeyword(text) || /\b(pay\s?checks?|dir\s?dep)\b/i.test(text);
}

/** Rows span the three previous calendar months through the budget user's local today. */
export function summarizeDashboardActivity(
  rows: ActivityTransaction[],
  today: string,
): DashboardActivity {
  const month = today.slice(0, 7);
  const firstPayday = new Date(today);
  firstPayday.setUTCDate(firstPayday.getUTCDate() - 6);
  const paycheckStart = firstPayday.toISOString().slice(0, 10);
  let paycheckDate: string | null = null;
  const firstActivityDay = new Date(today);
  firstActivityDay.setUTCDate(firstActivityDay.getUTCDate() - 89);
  const activityStart = firstActivityDay.toISOString().slice(0, 10);
  const accountCounts: DashboardActivity["accountCounts"] = {};
  const recordedMonths = new Set<string>();
  const purchases = new Map<number, Map<string, number[]>>();

  for (const row of rows) {
    if (row.date > today) continue;
    if (row.date >= activityStart) {
      const key =
        row.credit_card_id != null
          ? `card-${row.credit_card_id}`
          : row.account_id != null
            ? `account-${row.account_id}`
            : null;
      if (key) accountCounts[key] = (accountCounts[key] ?? 0) + 1;
    }
    if (row.transaction_type === "income") {
      if (
        row.date >= paycheckStart &&
        (!paycheckDate || row.date > paycheckDate) &&
        looksLikePaycheck(row)
      ) {
        paycheckDate = row.date;
      }
      continue;
    }
    const purchaseMonth = row.date.slice(0, 7);
    if (purchaseMonth < month) recordedMonths.add(purchaseMonth);
    // One purchase can have two lines charged to the same envelope.
    const amounts = new Map<number, number>();
    for (const split of row.splits) {
      amounts.set(
        split.category_id,
        (amounts.get(split.category_id) ?? 0) + cents(split.amount),
      );
    }
    for (const [id, amount] of amounts) {
      if (amount <= 0) continue;
      const byMonth = purchases.get(id) ?? new Map<string, number[]>();
      const charges = byMonth.get(purchaseMonth) ?? [];
      charges.push(amount);
      byMonth.set(purchaseMonth, charges);
      purchases.set(id, byMonth);
    }
  }

  const expectedSpending: DashboardActivity["expectedSpending"] = {};
  for (const [id, byMonth] of purchases) {
    const history = Array.from(recordedMonths, (m) => byMonth.get(m) ?? []);
    const typicalCount = calculateMedian(
      history.map((charges) => charges.length),
    );
    if (typicalCount < 3) continue;
    const purchasesLeft =
      Math.round(typicalCount) - (byMonth.get(month)?.length ?? 0);
    if (purchasesLeft > 0) {
      expectedSpending[id] = {
        purchasesLeft,
        amount:
          Math.round(purchasesLeft * calculateMedian(history.flat())) / 100,
      };
    }
  }
  return { paycheckDate, expectedSpending, accountCounts };
}

export function envelopesNeedingAttention(
  categories: Category[],
  activity: DashboardActivity | null,
) {
  return ordinaryEnvelopes(categories)
    .filter((category) => {
      const balance = cents(category.current_balance);
      const expected = activity?.expectedSpending[category.id];
      return (
        balance < 0 ||
        (balance > 0 && expected && balance < cents(expected.amount))
      );
    })
    .sort(
      (a, b) =>
        a.current_balance - b.current_balance || a.name.localeCompare(b.name),
    );
}
