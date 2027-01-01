import type { ActivityTransaction } from "./dashboard-activity";
import { cents, money, ordinaryEnvelopes } from "./new-look";
import { completedReportMonths } from "./budget-review";
import { chargeType, type ComingUp } from "./home-envelopes";
import { monthName } from "./home-status";
import { envelopeReviewHref } from "./envelope-navigation";
import type { Choice } from "./recurring-charges/types";
import type { Change } from "./recurring-charges/view";
import { calculateMedian } from "./recurring-transactions/utils/stats";
import type { Category } from "./types";

/** What stands out on the home page. It's all arithmetic. The rules are explained in docs/HOME_INSIGHTS.md. */

/** All money here is in cents. */
export const insightRules = {
  shown: 3,
  /** The first week says little about a month. */
  paceFromDay: 8,
  high: { atLeast: 5_000, share: 0.3 },
  /** Bought from this often, its pace during a month means something. */
  often: { amonth: 4, now: 3 },
  recapThroughDay: 10,
  recap: { atLeast: 10_000, share: 0.1, driver: 0.5 },
  over: { atLeast: 2_000, share: 0.1 },
  builtUp: { atLeast: 10_000, months: 3, used: 0.5 },
};

interface EnvelopeSpending {
  /** After refunds. */
  spent: number;
  /** The same, counting only through today's day of the month. */
  byNow: number;
  purchases: number;
}

export interface MonthSpending {
  month: string;
  /** Purchases run from the first week into the last, so it's fair to compare with. */
  full: boolean;
  /** Purchases minus refunds, the way Reports counts it. */
  total: number;
  envelopes: Record<number, EnvelopeSpending>;
}

/** The three months before this one, then this one. */
export function monthlySpending(rows: ActivityTransaction[], today: string): MonthSpending[] {
  const day = Number(today.slice(8));
  const months = new Map(
    [...completedReportMonths(today), today.slice(0, 7)].map((month) => [month, { month, first: 32, last: 0, total: 0, envelopes: {} as MonthSpending["envelopes"] }]),
  );
  for (const row of rows) {
    const month = months.get(row.date.slice(0, 7));
    if (!month || row.date > today) continue;
    const income = row.transaction_type === "income";
    const date = Number(row.date.slice(8));
    if (!income) {
      month.first = Math.min(month.first, date);
      month.last = Math.max(month.last, date);
    }
    // System envelopes hold pay and transfers. A purchase with no envelope still counts, but money in with none could be a paycheck.
    const sum = (system: boolean) => row.splits
      .filter(({ categories }) => !!(categories?.is_system || categories?.is_buffer) === system)
      .reduce((total, split) => total + cents(split.amount), 0);
    month.total += income ? -sum(false) : cents(row.total_amount) - sum(true);
    // One purchase can have two lines in the same envelope.
    const counted = new Set<number>();
    for (const split of row.splits) {
      const amount = cents(split.amount) * (income ? -1 : 1);
      const envelope = (month.envelopes[split.category_id] ??= { spent: 0, byNow: 0, purchases: 0 });
      envelope.spent += amount;
      if (date <= day) envelope.byNow += amount;
      if (!income && amount > 0 && !counted.has(split.category_id)) envelope.purchases += 1;
      counted.add(split.category_id);
    }
  }
  return Array.from(months.values(), ({ month, first, last, total, envelopes }) => ({
    month, total, envelopes, full: month !== today.slice(0, 7) && first <= 7 && last >= 24,
  }));
}

/** A change to one subscription or bill, with the charge it's about. */
export interface ChargeChange extends Pick<Change, "type" | "title" | "detail"> {
  chargeId: number;
  purchaseId: number;
}

type ChangeOf = Change & { charge: { choice?: Choice | null } };
/**
 * Someone can eat at the same place around the same day for months, and a pricier dinner isn't a price increase.
 * So it has to read as a subscription or a bill, or they have to have said it's one.
 */
export const chargeChanges = (changes: ChangeOf[]): ChargeChange[] =>
  changes.filter(({ charge }) => charge.choice === "keep" || chargeType(charge) !== "payment").map(({ charge, type, title, detail }) => ({
    type, title, detail, chargeId: Number(charge.key), purchaseId: charge.purchases[charge.purchases.length - 1].id,
  }));

export type InsightKind = "high" | "charge" | "recap" | "over" | "builtUp";
export interface Insight {
  /** Stays the same until there's something new to say, so hiding it lasts. */
  key: string;
  kind: InsightKind;
  title: string;
  detail: string;
  href: string;
  action: string;
  /** The envelope it's about, when it's about one. */
  envelope: string | null;
  /** The same thing as a question for the Assistant. */
  question: { title: string; prompt: string };
}

const about = (value: number) => `$${Math.round(value / 100).toLocaleString("en-US")}`;
const exact = (value: number) => money(value / 100);
const none: EnvelopeSpending = { spent: 0, byNow: 0, purchases: 0 };

export function homeInsights({ categories, spending, changes, coming, waiting, today, canEdit }: {
  categories: Category[];
  spending: MonthSpending[];
  /** Empty when this budget doesn't have Subscriptions & bills. */
  changes: ChargeChange[];
  coming: ComingUp[];
  /** Transactions waiting for review, which could still change what was spent. */
  waiting: number;
  today: string;
  canEdit: boolean;
}): Insight[] {
  const rules = insightRules;
  const past = spending.slice(0, -1);
  const now = spending[spending.length - 1];
  const comparable = past.length === 3 && past.every(({ full }) => full) && now.month === today.slice(0, 7);
  const day = Number(today.slice(8));
  const month = monthName(today);
  const names = past.map((row) => monthName(row.month));

  const high: Insight[] = [], over: Insight[] = [], builtUp: Insight[] = [];
  // Yearly costs, reserves and goals are meant to be spent in lumps, so their months can't be compared.
  const everyday = ordinaryEnvelopes(categories).filter((row) => !row.is_goal && (row.category_type ?? "monthly_expense") === "monthly_expense");
  for (const category of comparable ? everyday : []) {
    const { id, name } = category;
    const before = past.map((row) => row.envelopes[id] ?? none);
    const current = now.envelopes[id] ?? none;
    const balance = cents(category.current_balance), budget = cents(category.monthly_amount);
    const wholeMonth = calculateMedian(before.map(({ spent }) => spent));
    const active = before.filter((row) => row.purchases > 0).length;
    const average = before.reduce((sum, { spent }) => sum + spent, 0) / before.length;

    const often = calculateMedian(before.map((row) => row.purchases)) >= rules.often.amonth && current.purchases >= rules.often.now;
    const usual = often ? calculateMedian(before.map(({ byNow }) => byNow)) : wholeMonth;
    if (day >= rules.paceFromDay && balance >= 0 && active >= 2 && usual > 0 && current.spent - usual >= Math.max(rules.high.atLeast, usual * rules.high.share)) {
      const passed = current.spent > wholeMonth;
      const compared = passed ? `A usual whole month is about ${about(wholeMonth)}` : `By this day it’s usually about ${about(usual)}`;
      high.push({
        key: `high:${id}:${now.month}`, kind: "high", envelope: name,
        title: `${name} is running high`,
        detail: `${exact(current.spent)} so far in ${month}. ${compared}, and ${exact(balance)} is left.`,
        href: `/new/transactions?categoryId=${id}&startDate=${now.month}-01&endDate=${today}`, action: "See purchases",
        question: {
          title: `Why is ${name} running high?`,
          prompt: `I’ve spent ${exact(current.spent)} on ${name} so far in ${month}. ${compared}. What’s behind it, and where could I ease off?`,
        },
      });
      continue;
    }
    if (budget > 0 && before.every(({ spent }) => spent > budget) && average - budget >= Math.max(rules.over.atLeast, budget * rules.over.share)) {
      over.push({
        key: `over:${id}:${now.month}`, kind: "over", envelope: name,
        title: `${name} keeps going over its budget`,
        detail: `It went over ${exact(budget)} in ${names[0]}, ${names[1]} and ${names[2]}, by about ${about(average - budget)} a month.`,
        href: canEdit ? `/new/budget?review=${id}` : `/new/budget/${id}`, action: canEdit ? "Adjust budget" : "See envelope",
        question: {
          title: `Should I change my ${name} budget?`,
          prompt: `${name} went over its ${exact(budget)} budget in each of the last three months, by about ${about(average - budget)} a month. Should I raise the budget or cut back, and where could the money come from?`,
        },
      });
      continue;
    }
    if (
      !waiting && budget > 0 && active >= 2 && balance >= Math.max(rules.builtUp.atLeast, budget * rules.builtUp.months) &&
      average <= budget * rules.builtUp.used && before.every(({ spent }) => spent <= budget) &&
      !coming.some(({ categoryId }) => categoryId === id)
    ) {
      builtUp.push({
        key: `builtUp:${id}:${now.month}`, kind: "builtUp", envelope: name,
        title: `${name} has built up ${exact(balance)}`,
        detail: `It gets ${exact(budget)} a month, and you’ve used about ${about(Math.max(0, average))} a month since ${names[0]}.`,
        href: canEdit ? envelopeReviewHref(id, "transfer", "", "/new") : `/new/budget/${id}`, action: canEdit ? "Move money" : "See envelope",
        question: {
          title: `Where could extra ${name} money go?`,
          prompt: `${name} has built up ${exact(balance)}, and I’ve used about ${about(Math.max(0, average))} of its ${exact(budget)} budget a month lately. Where would that money help most?`,
        },
      });
    }
  }
  const largest = (rows: Insight[], amount: (id: number) => number) =>
    rows.sort((a, b) => amount(Number(b.key.split(":")[1])) - amount(Number(a.key.split(":")[1])));
  largest(high, (id) => now.envelopes[id].spent);
  largest(over, (id) => past.reduce((sum, row) => sum + row.envelopes[id].spent, 0));
  largest(builtUp, (id) => cents(categories.find((row) => row.id === id)!.current_balance));

  const charges = changes.map(({ type, title, detail, chargeId, purchaseId }): Insight & { type: ChargeChange["type"] } => ({
    key: `charge:${purchaseId}`, kind: "charge", type, title, detail, envelope: null,
    href: `/new/subscriptions/${chargeId}`, action: "See charge",
    question: { title: "What am I paying for every month?", prompt: `${title}. ${detail} Which of my subscriptions and bills cost the most, and which could I trim?` },
  }));
  const changed = charges.filter(({ type }) => type !== "new");
  return [
    ...high,
    // One is enough near the top. Subscriptions lists them all.
    ...changed.slice(0, 1),
    ...(comparable && day <= rules.recapThroughDay ? recap(past, categories, waiting) : []),
    ...over,
    ...changed.slice(1),
    ...charges.filter(({ type }) => type === "new"),
    ...builtUp,
  ];
}

/** How last month compared with the two before it. */
function recap(past: MonthSpending[], categories: Category[], waiting: number): Insight[] {
  const [first, second, last] = past;
  const { recap: rules } = insightRules;
  const before = (first.total + second.total) / 2;
  const change = last.total - before;
  if (Math.abs(change) < Math.max(rules.atLeast, before * rules.share)) return [];
  const more = change > 0;
  // Something still waiting could be from last month.
  if (!more && waiting) return [];
  const spent = (row: MonthSpending, id: number) => row.envelopes[id]?.spent ?? 0;
  const [driver] = ordinaryEnvelopes(categories)
    .map(({ id, name }) => ({ name, change: spent(last, id) - (spent(first, id) + spent(second, id)) / 2 }))
    .sort((a, b) => (more ? b.change - a.change : a.change - b.change));
  const mostly = driver && driver.change / change >= rules.driver ? ` ${driver.name} made up most of the difference.` : "";
  const month = monthName(last.month), word = more ? "more" : "less";
  const totals = `${exact(last.total)} in all. ${monthName(first.month)} and ${monthName(second.month)} averaged about ${about(before)}.${mostly}`;
  return [{
    key: `recap:${last.month}`, kind: "recap", envelope: null,
    title: `You spent about ${about(Math.abs(change))} ${word} in ${month}`,
    detail: totals,
    href: "/new/reports?dateRange=last-month", action: `See ${month}`,
    question: {
      title: `Why did I spend ${word} in ${month}?`,
      prompt: `I spent about ${about(Math.abs(change))} ${word} in ${month} than in the two months before it. ${totals} ${more ? "What changed, and is any of it likely to repeat?" : "What changed, and how could I keep it up?"}`,
    },
  }];
}
