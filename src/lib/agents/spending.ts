import {
  comparisonPeriod,
  summarizeBudgetReview,
  type BudgetReview,
  type ReportCategory,
  type ReviewPeriod,
} from '@/lib/budget-review';
import type { BudgetReviewRow } from '@/lib/budget-review-data';
import { cents } from '@/lib/new-look';
import { ExternalApiValidationError } from '@/lib/external-api/query-helpers';

/** A checking account, savings account or credit card a transaction belongs to. */
export interface MoneySource {
  id: number;
  name: string;
  kind: 'account' | 'credit card';
}

export type GroupBy = 'envelope' | 'merchant' | 'month' | 'account';
export const NO_ENVELOPE = 'No envelope';
const MAX_MONTHS = 60;

export const subtract = (a: number, b: number) => (cents(a) - cents(b)) / 100;

/** Finds the one record a person means, or says what the choices are. */
export function findByName<T extends { name: string }>(items: T[], name: string, what: string): T {
  const wanted = name.trim().toLowerCase();
  const exact = items.filter((item) => item.name.trim().toLowerCase() === wanted);
  // An archived envelope can share a live one's name. Callers list live ones first.
  if (exact.length) return exact[0];
  const partial = items.filter((item) => item.name.toLowerCase().includes(wanted));
  if (wanted && partial.length === 1) return partial[0];
  const choices = (partial.length ? partial : items).slice(0, 60).map((item) => item.name).join(', ');
  throw new ExternalApiValidationError(
    `${partial.length ? `More than one ${what} matches` : `No ${what} is named`} "${name}". Choose one of: ${choices || 'none yet'}.`
  );
}

/** Every calendar month a period touches, as YYYY-MM. */
export function monthsIn(start: string, end: string): string[] {
  const months: string[] = [];
  let [year, month] = start.split('-').map(Number);
  for (;;) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (key > end.slice(0, 7)) return months;
    if (months.length === MAX_MONTHS) {
      throw new ExternalApiValidationError(`Ask for ${MAX_MONTHS} months or fewer at a time.`);
    }
    months.push(key);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
}

const matchesText = (row: BudgetReviewRow, text: string) =>
  `${row.merchant_name}\n${row.description}`.toLowerCase().includes(text.trim().toLowerCase());

const matchesSource = (row: BudgetReviewRow, source: MoneySource) =>
  source.kind === 'account' ? row.account_id === source.id : row.credit_card_id === source.id;

/** Same rules as the Reports page: envelopes the app uses for transfers, card
 * payments and paychecks are left out of the totals and listed on their own. */
export function summarizeSpending(
  rows: BudgetReviewRow[],
  categories: ReportCategory[],
  sources: MoneySource[],
  options: {
    period: { start: string; end: string };
    groupBy: GroupBy;
    envelope?: ReportCategory;
    text?: string;
    source?: MoneySource;
    compare?: boolean;
    limit: number;
  }
) {
  const { period, groupBy, envelope, text, source, limit } = options;
  const matching = rows.filter(
    (row) => (!text || matchesText(row, text)) && (!source || matchesSource(row, source))
  );
  const comparison = options.compare ? comparisonPeriod(period) : null;
  const months = groupBy === 'month' ? monthsIn(period.start, period.end) : [];
  // Months are calendar months in the shared math, so hold rows to the period first.
  const inPeriod = matching.filter((row) => row.date >= period.start && row.date <= period.end);
  const includeSystem = !!(envelope?.is_system || envelope?.is_buffer);
  const review = (list: BudgetReviewRow[], against: ReviewPeriod | null, byMonth: string[], system: boolean): BudgetReview =>
    summarizeBudgetReview(list, categories, period, against, byMonth, system, envelope?.id ?? null);

  const result = review(matching, comparison, [], includeSystem);
  const line = (spent: number, moneyIn: number) => ({ spent, money_in: moneyIn, net_spent: subtract(spent, moneyIn) });

  let groups: Record<string, unknown>[];
  if (groupBy === 'envelope') {
    groups = result.categories.map((item) => ({
      envelope: item.name,
      ...line(item.expenses, item.incoming),
      ...(comparison ? { previous_spent: item.previousExpenses } : {}),
      ...(item.archived ? { archived: true } : {}),
    }));
  } else if (groupBy === 'merchant') {
    groups = result.merchants.map((item) => ({ merchant: item.name, spent: item.expenses, transactions: item.count }));
  } else if (groupBy === 'month') {
    groups = review(inPeriod, null, months, includeSystem).months.map((item) => ({
      month: item.month,
      ...line(item.expenses, item.incoming),
      transactions: item.count,
    }));
  } else {
    groups = [...sources, null]
      .map((from) => {
        const own = inPeriod.filter((row) =>
          from ? matchesSource(row, from) : row.account_id == null && row.credit_card_id == null
        );
        const totals = review(own, null, [], includeSystem).totals;
        return {
          account: from?.name ?? 'No account',
          ...(from ? { kind: from.kind } : {}),
          ...line(totals.expenses, totals.incoming),
          transactions: totals.count,
        };
      })
      .filter((item) => item.transactions > 0)
      .sort((a, b) => b.spent - a.spent);
  }

  const notCounted = includeSystem
    ? []
    : review(inPeriod, null, [], true).categories
        .filter((item) => item.system)
        .map((item) => ({ envelope: item.name, spent: item.expenses, money_in: item.incoming }));

  return {
    period,
    totals: {
      ...line(result.totals.expenses, result.totals.incoming),
      transactions: result.totals.count,
      without_an_envelope: result.totals.unassigned,
    },
    ...(comparison
      ? { previous: { period: comparison, spent: result.totals.previousExpenses, transactions: result.totals.previousCount } }
      : {}),
    group_by: groupBy,
    groups: groups.slice(0, limit),
    ...(groups.length > limit ? { groups_not_shown: groups.length - limit } : {}),
    not_counted_in_totals: notCounted,
  };
}

export function searchTransactions(
  rows: BudgetReviewRow[],
  categories: ReportCategory[],
  sources: MoneySource[],
  filters: {
    text?: string;
    envelope?: ReportCategory | typeof NO_ENVELOPE;
    source?: MoneySource;
    type?: 'expense' | 'income';
    minAmount?: number;
    maxAmount?: number;
    sort: 'newest' | 'oldest' | 'largest';
    limit: number;
    offset: number;
  }
) {
  const names = new Map(categories.map((category) => [category.id, category.name]));
  const { envelope } = filters;
  let spent = 0;
  let moneyIn = 0;

  const matches = rows.flatMap((row) => {
    const type = row.transaction_type === 'income' ? 'income' : 'expense';
    const total = cents(Number(row.total_amount));
    if (filters.type && filters.type !== type) return [];
    if (filters.text && !matchesText(row, filters.text)) return [];
    if (filters.source && !matchesSource(row, filters.source)) return [];
    if (filters.minAmount !== undefined && total < cents(filters.minAmount)) return [];
    if (filters.maxAmount !== undefined && total > cents(filters.maxAmount)) return [];

    const parts = row.splits.map((split) => ({
      id: names.has(split.category_id) ? split.category_id : null,
      amount: cents(Number(split.amount)),
    }));
    const assigned = parts.reduce((sum, part) => sum + part.amount, 0);
    if (total > assigned) parts.push({ id: null, amount: total - assigned });
    // For a split purchase, count only the part in the envelope that was asked about.
    const counted = envelope
      ? parts.filter((part) => part.id === (envelope === NO_ENVELOPE ? null : envelope.id))
      : parts;
    if (envelope && !counted.length) return [];
    const amount = counted.reduce((sum, part) => sum + part.amount, 0);
    if (type === 'income') moneyIn += amount;
    else spent += amount;

    const from = filters.source ?? sources.find((source) => matchesSource(row, source));
    return [{
      id: row.id,
      date: row.date,
      merchant: row.merchant_name,
      description: row.description,
      type,
      amount: total / 100,
      account: from?.name ?? null,
      envelopes: parts.map((part) => ({
        name: part.id === null ? NO_ENVELOPE : names.get(part.id)!,
        amount: part.amount / 100,
      })),
    }];
  });

  matches.sort((a, b) =>
    filters.sort === 'largest'
      ? b.amount - a.amount || b.id - a.id
      : (filters.sort === 'oldest' ? 1 : -1) * (a.date.localeCompare(b.date) || a.id - b.id)
  );
  const next = filters.offset + filters.limit;
  return {
    matches: matches.length,
    totals_for_all_matches: { spent: spent / 100, money_in: moneyIn / 100 },
    transactions: matches.slice(filters.offset, next),
    ...(matches.length > next ? { next_offset: next } : {}),
  };
}
