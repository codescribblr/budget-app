import { cents } from "./new-look";
import { daysBetween } from "./recurring-transactions/utils/dates";
import { calculateMedian } from "./recurring-transactions/utils/stats";
import type { MonthSpending } from "./home-insights";
import { hasPayrollKeyword } from "./recurring-transactions/classification/text-utils";

export interface ActivityTransaction {
  date: string;
  description: string;
  total_amount: number;
  transaction_type: string | null;
  account_id: number | null;
  credit_card_id: number | null;
  is_historical?: boolean | null;
  splits: {
    category_id: number;
    amount: number;
    categories: { name: string; is_system?: boolean | null; is_buffer?: boolean | null } | null;
  }[];
}

interface ExpectedSpending {
  purchasesLeft: number;
  amount: number;
}

interface LedgerActivity {
  accountCounts: Record<string, number>;
  /** Net cents that moved well after an account's balance last changed, so the balance can't include it. */
  missed: Record<string, number>;
  latestPurchase: string | null;
  paycheckDate: string | null;
  expectedSpending: Record<number, ExpectedSpending>;
}

export interface DashboardActivity extends LedgerActivity {
  /** Transactions waiting in the import queue. */
  waiting: number;
  /** How often this person bought from and opened each envelope in the last 90 days. */
  used: { id: number; purchases: number; looks: number }[];
  /** The envelopes this person pinned. */
  pinned: number[];
  /** The three months before this one, then this one. */
  spending: MonthSpending[];
}

/** Purchases are often imported weekly, so a shorter gap is not a sign of missing records. */
const PURCHASE_RECORDS_STALE_AFTER_DAYS = 7;

/**
 * The share of a typical month's purchases that can still be ahead. While this month's purchases are
 * up to date, the ones already recorded show what is left, so nothing is limited. When they are missing
 * or stop well before today, only the days left in the month (including today) can be counted on.
 */
function shareOfMonthAhead(latestPurchase: string, today: string) {
  const [year, month, day] = today.split("-").map(Number);
  if (
    latestPurchase.slice(0, 7) === today.slice(0, 7) &&
    daysBetween(latestPurchase, today) <= PURCHASE_RECORDS_STALE_AFTER_DAYS
  )
    return 1;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return (daysInMonth - day + 1) / daysInMonth;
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

/** Banks can post a purchase a day or two after it's made, so that long isn't a sign of an old balance. */
const POSTING_DAYS = 3;

/** Rows span the three previous calendar months through the budget user's local today. */
export function summarizeDashboardActivity(
  rows: ActivityTransaction[],
  today: string,
  /** The day each account's balance last changed. */
  changed: Record<string, string> = {},
): LedgerActivity {
  const month = today.slice(0, 7);
  const firstPayday = new Date(today);
  firstPayday.setUTCDate(firstPayday.getUTCDate() - 6);
  const paycheckStart = firstPayday.toISOString().slice(0, 10);
  let paycheckDate: string | null = null;
  const firstActivityDay = new Date(today);
  firstActivityDay.setUTCDate(firstActivityDay.getUTCDate() - 89);
  const activityStart = firstActivityDay.toISOString().slice(0, 10);
  const accountCounts: LedgerActivity["accountCounts"] = {};
  const missed: LedgerActivity["missed"] = {};
  const recordedMonths = new Set<string>();
  const purchases = new Map<number, Map<string, number[]>>();
  // Across every envelope: one envelope can be quiet while the budget's records are current.
  let latestPurchase = "";

  for (const row of rows) {
    if (row.date > today) continue;
    if (row.date >= activityStart) {
      const key =
        row.credit_card_id != null
          ? `card-${row.credit_card_id}`
          : row.account_id != null
            ? `account-${row.account_id}`
            : null;
      if (key) {
        accountCounts[key] = (accountCounts[key] ?? 0) + 1;
        // History brought in from elsewhere doesn't move a balance.
        if (changed[key] && !row.is_historical && daysBetween(changed[key], row.date) >= POSTING_DAYS) {
          missed[key] = (missed[key] ?? 0) + cents(row.total_amount) * (row.transaction_type === "income" ? 1 : -1);
        }
      }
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
    if (row.date > latestPurchase) latestPurchase = row.date;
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

  const monthAhead = shareOfMonthAhead(latestPurchase, today);
  const expectedSpending: LedgerActivity["expectedSpending"] = {};
  for (const [id, byMonth] of purchases) {
    const history = Array.from(recordedMonths, (m) => byMonth.get(m) ?? []);
    const typicalCount = calculateMedian(
      history.map((charges) => charges.length),
    );
    if (typicalCount < 3) continue;
    const purchasesLeft = Math.min(
      Math.round(typicalCount) - (byMonth.get(month)?.length ?? 0),
      Math.round(typicalCount * monthAhead),
    );
    if (purchasesLeft > 0) {
      expectedSpending[id] = {
        purchasesLeft,
        amount:
          Math.round(purchasesLeft * calculateMedian(history.flat())) / 100,
      };
    }
  }
  return {
    paycheckDate,
    expectedSpending,
    accountCounts,
    missed,
    latestPurchase: latestPurchase || null,
  };
}
