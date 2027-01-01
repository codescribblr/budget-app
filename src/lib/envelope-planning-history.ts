import { cents, money } from "./new-look";

export type HistoryRange = 3 | 6 | 12;

export interface HistoryEntry {
  /** One transaction per envelope, even when multiple splits belong to it. */
  id: number;
  date: number; // Day of the calendar month
  label: string;
  amount: number; // Signed dollars
  kind: "expense" | "credit";
}

export interface EnvelopeHistory {
  /** First complete month. Index 12 is for current activity only. */
  fullFrom: number;
  /** null means no history yet. An empty array means no activity that month. */
  history: (HistoryEntry[] | null)[];
}

export interface PlanningHistory {
  budgetId: number;
  userId: string;
  months: string[];
  envelopes: Record<number, EnvelopeHistory>;
}

export interface EnvelopePlanInput {
  plan: number | null;
  type: "monthly" | "annual" | "reserve";
  goal?: boolean;
  target?: number | null;
  available: number;
}

export interface EnvelopeAnalysis extends EnvelopeHistory {
  historyTotals: (number | null)[];
  costs: (number | null)[];
  credits: number[];
  periodCredits: number;
  period: HistoryRange;
  net: boolean;
  spent: number;
  plan: number | null;
  series: (number | null)[];
  count: number;
  average: number | null;
  variance: number | null;
  over: number;
  under: number;
  rec: "none" | "up" | "down" | "hold";
  reason: string;
  why: string;
  suggestion: number | null;
  delta: number | null;
}

/** Twelve completed months followed by the local month selected by the budget. */
export function planningMonths(month: string): string[] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < "1900-01" || month > "2100-12")
    return [];
  const [year, number] = month.split("-").map(Number);
  return Array.from({ length: 13 }, (_, i) =>
    new Date(Date.UTC(year - 1, number - 1 + i, 1)).toISOString().slice(0, 7),
  );
}

export interface PlanningCategory {
  id: number;
  created_at: string;
  is_system: boolean | null;
  is_buffer: boolean | null;
  is_archived: boolean | null;
  prior: { id: number }[];
}

export interface PlanningSplit {
  category_id: number;
  transaction_id: number;
  amount: string | number;
  transactions: {
    date: string;
    description: string;
    transaction_type: string | null;
    budget_account_id: number;
  };
}

/** Build chart and activity from the same ledger. Imported history can predate
 * the envelope's creation, and its first partial month is activity only. */
export function groupEnvelopeHistory(
  budgetId: number,
  months: string[],
  categories: PlanningCategory[],
  splits: PlanningSplit[],
): PlanningHistory["envelopes"] {
  type Portion = Omit<HistoryEntry, "amount"> & { cents: number };
  const groups = new Map<number, { start: string; entries: Map<number, Portion>[] }>();
  for (const category of categories) {
    if (category.is_system || category.is_archived || category.is_buffer) continue;
    groups.set(category.id, {
      start: category.prior.length ? months[0] + "-01" : category.created_at.slice(0, 10),
      entries: months.map(() => new Map()),
    });
  }
  for (const split of splits) {
    const tx = split.transactions;
    const group = groups.get(split.category_id);
    if (!group || tx.budget_account_id !== budgetId) continue;
    const month = months.indexOf(tx.date.slice(0, 7));
    if (month < 0) continue;
    if (tx.date < group.start) group.start = tx.date;
    const amount = cents(Number(split.amount));
    if (!Number.isSafeInteger(amount) || amount < 0 || split.amount == null || split.amount === "")
      throw new Error("Invalid envelope split.");
    const credit = tx.transaction_type === "income";
    const entries = group.entries[month];
    const existing = entries.get(split.transaction_id);
    const signed = credit ? amount : -amount;
    if (existing) existing.cents += signed;
    else entries.set(split.transaction_id, {
      id: split.transaction_id,
      date: Number(tx.date.slice(8, 10)),
      label: tx.description,
      cents: signed,
      kind: credit ? "credit" : "expense",
    });
  }
  const envelopes: PlanningHistory["envelopes"] = {};
  for (const [id, { start, entries }] of groups) {
    const first = months.findIndex((month) => month + "-01" >= start);
    envelopes[id] = {
      fullFrom: first < 0 ? 12 : first,
      history: months.map((month, index) => {
        if (index < 12 && month < start.slice(0, 7)) return null;
        return Array.from(entries[index].values())
          .sort((a, b) => b.date - a.date || b.id - a.id)
          .map(({ cents, ...entry }) => ({ ...entry, amount: cents / 100 }));
      }),
    };
  }
  return envelopes;
}

const dollars = (n: number) => n / 100;
const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);
const formatted = (n: number) => money(dollars(n));

/** Choose in cents, using the year's actual total for irregular expenses.
 * Quiet months after the envelope opened count, missing months do not. */
function recommend(
  input: EnvelopePlanInput,
  plan: number | null,
  period: { count: number; purchases: number; total: number; over: number; under: number },
) {
  function skip(reason: string, why: string) {
    return { rec: "none" as const, reason, why, suggestion: null, delta: null };
  }
  if (plan === null) return skip("Check the budget", "Enter a valid monthly amount to compare it with spending.");
  if (input.goal) return skip("Linked to a goal", "Set this contribution based on your goal.");
  if (input.type === "reserve") {
    const target = cents(input.target ?? 0);
    const left = target - cents(input.available);
    const months = plan ? Math.ceil(left / plan) : 0;
    const why = target <= 0 ? "Set a balance target in Details."
      : left <= 0 ? "Your reserve is fully funded. Review upcoming expenses before adding more."
      : `${formatted(left)} left to reach ${formatted(target)}. ` +
        (months ? `At this rate, that’s about ${months} more ${months === 1 ? "month" : "months"}.`
          : "Choose how much to set aside each month.");
    return skip("Reserve progress", why);
  }
  const annual = input.type === "annual";
  const { count, purchases, total, over, under } = period;
  if (annual && count < 12)
    return skip("More history needed", "This envelope has less than a full year of history. Check the next bill before changing its target.");
  if (count < 3)
    return skip("More history needed", "At least three full months of spending history are needed for a suggestion.");
  if (!purchases)
    return skip("No recorded spending", "There were no purchases in this period. Check what this envelope is for before changing it.");
  if (total <= 0)
    return skip("Review credits", "Credits covered all spending in this period. Review the activity before changing this budget.");

  // Scale both sides of the $5 and 5% thresholds to compare integer cents.
  // For annual bills, compare the entire year before rounding its monthly share.
  const average = Math.round(total / count);
  const basis = annual ? total : average;
  const months = annual ? count : 1;
  const near = Math.abs(basis - plan * months) * 20 <= Math.max(10_000, plan) * months;
  const direction = average > plan ? over : under;
  const unit = basis < 5_000 * months ? 100 : 500;
  const target = near || (!annual && direction <= count / 2)
    ? plan
    : Math.max(100, Math.round(basis / (unit * months)) * unit);
  const rec: EnvelopeAnalysis["rec"] = target === plan ? "hold" : target > plan ? "up" : "down";
  const monthly = formatted(average);
  const why = annual
    ? `Over the last 12 full months, ${formatted(total)} works out to ${monthly} a month. Check upcoming bills before changing your plan.`
    : near ? `Your average of ${monthly} a month is close to this budget.`
    : rec === "hold" ? `You averaged ${monthly} a month, but there’s no consistent pattern above or below this budget.`
    : `Spending was ${rec === "up" ? "over" : "under"} ${formatted(plan)} in ${direction} of ${count} months, averaging ${monthly} a month.`;
  return { rec, reason: "", why, suggestion: dollars(target), delta: dollars(target - plan) };
}

export function calculateEnvelopeHistory(
  input: EnvelopePlanInput,
  envelope: EnvelopeHistory | undefined,
  range: HistoryRange,
  net = false,
): EnvelopeAnalysis {
  const { fullFrom, history } = envelope ?? {
    fullFrom: 12,
    history: Array.from({ length: 13 }, (_, i) => i === 12 ? [] : null),
  };
  const plan = input.plan != null && Number.isFinite(input.plan) && input.plan >= 0 ? cents(input.plan) : null;
  const costs = history.map((rows) => rows?.reduce((n, row) => n + Math.max(0, -cents(row.amount)), 0) ?? null);
  const credits = history.map((rows) => rows?.reduce((n, row) => n + Math.max(0, cents(row.amount)), 0) ?? 0);
  const totals = costs.map((n, i) => n === null ? null : n - (net ? credits[i] : 0));
  const complete = totals.slice(0, 12).map((n, i) => i < fullFrom ? null : n);
  const series = complete.slice(-range);
  const sample = series.filter((n) => n !== null);
  const count = sample.length;
  const total = sum(sample);
  const over = plan == null ? 0 : sample.filter((n) => n > plan).length;
  const under = plan == null ? 0 : sample.filter((n) => n < plan).length;
  const period = input.type === "annual" ? 12 : range;
  const start = Math.max(fullFrom, 12 - period);
  const periodCredits = sum(credits.slice(start, 12));
  const periodCosts = sum(costs.slice(start, 12).filter((n) => n !== null));
  const recommendation = recommend(input, plan, {
    count: complete.slice(-period).filter((n) => n !== null).length,
    purchases: periodCosts,
    total: periodCosts - (net ? periodCredits : 0),
    over, under,
  });
  const amount = (n: number | null) => n == null ? null : dollars(n);
  return {
    fullFrom, history, historyTotals: totals.map(amount), costs: costs.map(amount),
    credits: credits.map(dollars), periodCredits: dollars(periodCredits),
    period, net, spent: dollars(totals[12] ?? 0), plan: amount(plan),
    series: series.map(amount), count,
    average: count ? dollars(Math.round(total / count)) : null,
    variance: plan != null && count ? dollars(total - plan * count) : null,
    over, under, ...recommendation,
  };
}
