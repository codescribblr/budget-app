import type { ReportCategory, ReportTransaction } from "../budget-review";
import { cents } from "../new-look";

/** Complete months in a full read. Enough to compare a year with the year before. */
export const LONGEST_HISTORY = 24;

export interface LedgerCategory extends ReportCategory {
  created_at: string;
  annual_target?: number | null;
  target_balance?: number | null;
}

export interface LedgerTransaction extends ReportTransaction {
  account_id?: number | null;
  credit_card_id?: number | null;
}

export interface LedgerEnvelope {
  id: number;
  name: string;
  type: "monthly" | "annual" | "reserve";
  goal: boolean;
  archived: boolean;
  created: string;
  /** Cents */
  monthly: number;
  yearly: number | null;
  target: number | null;
  balance: number;
}

export interface LedgerMerchant {
  name: string;
  /** Opens this merchant in Transactions. Others are found by name. */
  groupId: number | null;
}

/** One purchase or refund in one envelope. Cents are negative for a refund, and envelope is -1 when it has none. */
export type LedgerEntry = [id: number, month: number, day: number, envelope: number, merchant: number, cents: number];

export interface SpendingLedger {
  budgetId: number;
  asOf: string;
  /** Oldest first. The last one is the month in progress. */
  months: string[];
  envelopes: LedgerEnvelope[];
  merchants: LedgerMerchant[];
  entries: LedgerEntry[];
  /** Everything recorded, including transfers and pay, to tell a quiet month from a missing import. */
  recorded: {
    first: string | null;
    latest: string | null;
    counts: number[];
    sources: { kind: "account" | "card"; id: number; counts: number[] }[];
  };
}

export const daysIn = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
export const monthEnd = (month: string) => `${month}-${String(daysIn(month)).padStart(2, "0")}`;
export const sum = (values: readonly number[]) => values.reduce((total, n) => total + n, 0);

/** The point a share of the values sit below. Halfway values are averaged, in whole cents. */
export function quantile(values: readonly number[], share: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * share, low = Math.floor(at);
  return Math.round(sorted[low] + ((sorted[low + 1] ?? sorted[low]) - sorted[low]) * (at - low));
}
export const median = (values: readonly number[]) => quantile(values, 0.5);

/** So many complete months, then the month of this date. */
export function historyMonths(asOf: string, complete: number): string[] {
  const [year, month] = asOf.split("-").map(Number);
  return Array.from({ length: complete + 1 }, (_, i) =>
    new Date(Date.UTC(year, month - 1 - complete + i, 1)).toISOString().slice(0, 7),
  );
}

/**
 * Spending is purchases minus refunds. Money in is a refund only when it's in an
 * ordinary envelope. With no envelope it could be a paycheck, so it's left out.
 */
export function buildLedger({ budgetId, asOf, complete, first, transactions, categories }: {
  budgetId: number;
  asOf: string;
  complete: number;
  /** The budget's first transaction ever, which can be before this read. */
  first: string | null;
  transactions: LedgerTransaction[];
  categories: LedgerCategory[];
}): SpendingLedger {
  const months = historyMonths(asOf, complete);
  const position = new Map(months.map((month, i) => [month, i]));
  const known = new Map(categories.map((c) => [c.id, c]));
  const ordinary = categories.filter((c) => !c.is_system && !c.is_buffer);
  const envelopeAt = new Map(ordinary.map((c, i) => [c.id, i]));
  const merchants: LedgerMerchant[] = [], merchantAt = new Map<string, number>();
  const sources = new Map<string, SpendingLedger["recorded"]["sources"][number]>();
  const counts = months.map(() => 0);
  const entries: LedgerEntry[] = [];
  let latest: string | null = null;

  for (const row of transactions) {
    const month = position.get(row.date.slice(0, 7));
    if (month === undefined || row.date > asOf) continue;
    const total = cents(Number(row.total_amount));
    if (!Number.isSafeInteger(total) || total < 0) throw new Error("Invalid transaction amount.");

    counts[month]++;
    if (!latest || row.date > latest) latest = row.date;
    const source = row.account_id ? (["account", row.account_id] as const) : row.credit_card_id ? (["card", row.credit_card_id] as const) : null;
    if (source) {
      const key = source.join(":");
      if (!sources.has(key)) sources.set(key, { kind: source[0], id: source[1], counts: months.map(() => 0) });
      sources.get(key)!.counts[month]++;
    }

    const refund = row.transaction_type === "income";
    // Two parts in one envelope are still one purchase.
    const parts = new Map<number, number>();
    let placed = 0;
    for (const split of row.splits) {
      const amount = cents(Number(split.amount));
      if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("Invalid split amount.");
      placed += amount;
      const category = known.get(split.category_id);
      if (category?.is_system || category?.is_buffer) continue;
      const at = envelopeAt.get(split.category_id) ?? -1;
      parts.set(at, (parts.get(at) ?? 0) + amount);
    }
    if (placed > total) throw new Error("Transaction split amounts exceed the transaction total.");
    if (total > placed) parts.set(-1, (parts.get(-1) ?? 0) + total - placed);
    if (refund) parts.delete(-1);

    for (const [envelope, amount] of parts) {
      if (!amount) continue;
      const name = row.merchant_name || "Unassigned merchant";
      const key = row.merchant_override_id ? `override:${row.merchant_override_id}` : row.merchant_group_id ? `group:${row.merchant_group_id}` : `name:${name}`;
      if (!merchantAt.has(key)) {
        merchantAt.set(key, merchants.length);
        merchants.push({ name, groupId: row.merchant_override_id ? null : row.merchant_group_id || null });
      }
      entries.push([row.id, month, Number(row.date.slice(8, 10)), envelope, merchantAt.get(key)!, refund ? -amount : amount]);
    }
  }

  return {
    budgetId, asOf, months, merchants, entries,
    envelopes: ordinary.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.category_type === "accumulation" ? "annual" : c.category_type === "target_balance" ? "reserve" : "monthly",
      goal: !!c.is_goal,
      archived: !!c.is_archived,
      created: c.created_at.slice(0, 10),
      monthly: cents(Number(c.monthly_amount) || 0),
      yearly: c.category_type === "accumulation" ? cents(Number(c.annual_target ?? 0)) || cents(Number(c.monthly_amount) || 0) * 12 : null,
      target: c.category_type === "target_balance" ? cents(Number(c.target_balance ?? 0)) : null,
      balance: cents(Number(c.current_balance) || 0),
    })),
    recorded: { first, latest, counts, sources: [...sources.values()] },
  };
}

/** Spending in each month, for whichever entries match. */
export function monthlySpending(ledger: SpendingLedger, match: (entry: LedgerEntry) => boolean = () => true) {
  const totals = ledger.months.map(() => 0);
  for (const entry of ledger.entries) if (match(entry)) totals[entry[1]] += entry[5];
  return totals;
}
