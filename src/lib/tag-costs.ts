import { cents } from "./new-look";
import { daysBetween } from "./recurring-charges/schedule";
import { allTags, taggedAmount } from "./split-tags";

/** A transaction with its tags, as the tag pages load it. Each tag is on the whole transaction or on one of its splits. */
export interface TaggedTransaction {
  id: number;
  date: string;
  /** The store, when we know it. */
  name: string;
  description: string;
  transaction_type: "income" | "expense";
  total_amount: number;
  tags: { id: number }[];
  splits: { category_id: number; amount: number; tags: { id: number }[] }[];
}

/** Every amount is in whole cents. Money out counts up and money back counts down. */
export interface TagCost {
  spent: number;
  back: number;
  cost: number;
  count: number;
  first: string | null;
  last: string | null;
  /** Largest first. They add up to the cost. Money without an envelope has no id. */
  envelopes: { id: number | null; cents: number }[];
}

/** One transaction's share of some tags. */
export interface TagEntry {
  transaction: TaggedTransaction;
  cents: number;
  envelopes: { id: number | null; cents: number }[];
}

const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0);
const addTo = (totals: Map<number | null, number>, id: number | null, amount: number) => totals.set(id, (totals.get(id) ?? 0) + amount);
const listed = (totals: Map<number | null, number>) =>
  [...totals].flatMap(([id, cents]) => (cents ? [{ id, cents }] : [])).sort((a, b) => b.cents - a.cents || (a.id ?? 0) - (b.id ?? 0));

/** What each transaction spent on any of these tags. A split with two of them counts once. */
export function entriesFor(transactions: TaggedTransaction[], ids: number[]): TagEntry[] {
  const chosen = new Set(ids);
  const only = (tags: { id: number }[]) => tags.filter(({ id }) => chosen.has(id));
  return transactions.flatMap((transaction) => {
    const tags = only(transaction.tags);
    const splits = transaction.splits.map((split) => ({ ...split, tags: only(split.tags) }));
    if (!allTags({ tags, splits }).length) return [];
    const sign = transaction.transaction_type === "income" ? -1 : 1;
    const amount = cents(taggedAmount({ ...transaction, tags, splits }));
    const envelopes = new Map<number | null, number>();
    for (const split of splits) if (tags.length || split.tags.length) addTo(envelopes, split.category_id, sign * cents(split.amount));
    // Whatever isn't in an envelope still counts, so the envelopes add up to the cost.
    addTo(envelopes, null, sign * amount - sum([...envelopes.values()]));
    return [{ transaction, cents: sign * amount, envelopes: listed(envelopes) }];
  });
}

export function addUp(entries: TagEntry[]): TagCost {
  const envelopes = new Map<number | null, number>();
  for (const entry of entries) for (const { id, cents } of entry.envelopes) addTo(envelopes, id, cents);
  const amounts = entries.map((entry) => entry.cents);
  const dates = entries.map(({ transaction }) => transaction.date).sort();
  return {
    spent: sum(amounts.filter((amount) => amount > 0)),
    back: sum(amounts.map((amount) => Math.max(0, -amount))),
    cost: sum(amounts),
    count: entries.length,
    first: dates[0] ?? null,
    last: dates.at(-1) ?? null,
    envelopes: listed(envelopes),
  };
}

export const costOf = (transactions: TaggedTransaction[], ids: number[]) => addUp(entriesFor(transactions, ids));

/** Only the transactions on these days. Leaving out an end leaves it open. */
export const within = (transactions: TaggedTransaction[], start: string | null, end: string | null) =>
  start || end ? transactions.filter(({ date }) => (!start || date >= start) && (!end || date <= end)) : transactions;

/**
 * Tags next to each other. Money with two of them is in both costs, so adding
 * the costs up says more than was spent. `together` counts it once, and
 * `shared` is the difference.
 */
export function compareTags(transactions: TaggedTransaction[], ids: number[]) {
  const costs = new Map(ids.map((id) => [id, costOf(transactions, [id])]));
  const together = entriesFor(transactions, ids);
  const alone = new Map<number, number>();
  for (const id of ids) for (const entry of entriesFor(transactions, [id])) alone.set(entry.transaction.id, (alone.get(entry.transaction.id) ?? 0) + Math.abs(entry.cents));
  const total = addUp(together);
  return {
    costs,
    together: total,
    shared: {
      cents: sum([...costs.values()].map(({ cost }) => cost)) - total.cost,
      count: together.filter((entry) => alone.get(entry.transaction.id)! > Math.abs(entry.cents)).length,
    },
  };
}

/** What merging one tag into another would do. */
export function previewMerge(transactions: TaggedTransaction[], from: number, into: number) {
  const swap = (tags: { id: number }[]) => tags.map((tag) => (tag.id === from ? { id: into } : tag));
  const merged = transactions.map((transaction) => ({
    ...transaction, tags: swap(transaction.tags), splits: transaction.splits.map((split) => ({ ...split, tags: swap(split.tags) })),
  }));
  const has = (transaction: TaggedTransaction, id: number) => allTags(transaction).some((tag) => tag.id === id);
  const used = transactions.filter((transaction) => has(transaction, from));
  return {
    moving: used.length,
    both: used.filter((transaction) => has(transaction, into)).length,
    before: costOf(transactions, [into]),
    after: costOf(merged, [into]),
  };
}

/** The days a trip or event most likely took place. Booking a flight months ahead doesn't stretch it. */
export function busiestStretch(entries: TagEntry[]) {
  const dates = entries.filter((entry) => entry.cents > 0).map(({ transaction }) => transaction.date).sort();
  const stretches: string[][] = [];
  for (const date of dates) {
    const latest = stretches.at(-1);
    if (latest && daysBetween(latest.at(-1)!, date) <= 3) latest.push(date);
    else stretches.push([date]);
  }
  const busiest = stretches.reduce<string[]>((best, stretch) => (stretch.length >= best.length ? stretch : best), []);
  if (busiest.length < 3 || busiest.length * 2 < dates.length) return null;
  const [start, end] = [busiest[0], busiest.at(-1)!];
  const days = daysBetween(start, end) + 1;
  return days >= 2 && days <= 31 ? { start, end, days, count: busiest.length } : null;
}

/** Spending by day for something short, by month for up to two years, and by year after that. Empty ones are included. */
export function costOverTime(entries: TagEntry[]): { unit: "day" | "month" | "year"; bars: { key: string; cents: number }[] } {
  const { first, last } = addUp(entries);
  if (!first || !last) return { unit: "day", bars: [] };
  const months = (Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(last.slice(5, 7)) - Number(first.slice(5, 7)) + 1;
  const days = daysBetween(first, last) + 1;
  const unit = days <= 45 ? "day" : months <= 24 ? "month" : "year";
  const length = { day: 10, month: 7, year: 4 }[unit];
  const keys = unit === "day"
    ? Array.from({ length: days }, (_, i) => new Date(Date.parse(first) + i * 86_400_000).toISOString().slice(0, 10))
    : unit === "month"
      ? Array.from({ length: months }, (_, i) => new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1 + i, 1)).toISOString().slice(0, 7))
      : Array.from({ length: Number(last.slice(0, 4)) - Number(first.slice(0, 4)) + 1 }, (_, i) => String(Number(first.slice(0, 4)) + i));
  const totals = new Map(keys.map((key) => [key, 0]));
  for (const { transaction, cents } of entries) {
    const key = transaction.date.slice(0, length);
    totals.set(key, (totals.get(key) ?? 0) + cents);
  }
  return { unit, bars: [...totals].map(([key, cents]) => ({ key, cents })) };
}

const format = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

/** "Jun 12 – 19, 2026", with only the parts that differ said twice. */
export function dateSpan(first: string, last: string) {
  const full = { month: "short", day: "numeric", year: "numeric" } as const;
  if (first === last) return format(first, full);
  if (first.slice(0, 7) === last.slice(0, 7)) return `${format(first, { month: "short", day: "numeric" })} – ${format(last, { day: "numeric" })}, ${last.slice(0, 4)}`;
  if (first.slice(0, 4) === last.slice(0, 4)) return `${format(first, { month: "short", day: "numeric" })} – ${format(last, full)}`;
  return `${format(first, full)} – ${format(last, full)}`;
}

export function barLabel(key: string, unit: "day" | "month" | "year") {
  if (unit === "day") return format(key, { month: "short", day: "numeric" });
  return unit === "month" ? format(`${key}-01`, { month: "short", year: "numeric" }) : key;
}

export const dateBefore = (date: string, days: number) => new Date(Date.parse(date) - days * 86_400_000).toISOString().slice(0, 10);

/** Spending that doesn't have a tag yet. Money that only moved between your own accounts isn't spending. */
export function withoutTag<T extends TaggedTransaction>(transactions: T[], id: number, notSpending: Set<number>): T[] {
  return transactions.filter((transaction) =>
    transaction.transaction_type === "expense" &&
    !allTags(transaction).some((tag) => tag.id === id) &&
    !(transaction.splits.length && transaction.splits.every(({ category_id }) => notSpending.has(category_id))));
}

/** The envelope behind most of the difference between two tags, when one envelope is. */
export function mainDifference(a: TagCost, b: TagCost): { id: number | null; cents: number } | null {
  const difference = a.cost - b.cost;
  const by = new Map<number | null, number>();
  for (const { id, cents } of a.envelopes) addTo(by, id, cents);
  for (const { id, cents } of b.envelopes) addTo(by, id, -cents);
  const [most] = listed(by).sort((x, y) => (y.cents - x.cents) * Math.sign(difference));
  return most && most.cents * 2 * Math.sign(difference) > Math.abs(difference) ? most : null;
}
