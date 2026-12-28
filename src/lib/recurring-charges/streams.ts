import { median } from "./amounts";
import { factFor, merchantFacts, payeeOf, readsLike } from "./merchants";
import { addMonths, dateAfter, daysBetween, rhythms } from "./schedule";
import type { MerchantFact, Price, Purchase, Rhythm, Stream } from "./types";

/**
 * One company can bill for several things: two houses, two phone lines, several web
 * domains. So this doesn't ask "does this merchant repeat?" It follows each
 * charge to the one it most likely continues as, keeps the longest believable
 * run, takes it out, and looks again at what's left.
 */
interface Item {
  purchase: Purchase;
  /** A customer or account number, when the bank's text has one that repeats. */
  account: string | null;
  words: Set<string>;
  like: ReturnType<typeof readsLike>;
}
interface Run {
  items: Item[];
  rhythm: Rhythm;
  /** How far each charge landed from the day it was expected. */
  off: number[];
  skipped: number;
}
type Belief = "sure" | "maybe";
interface Found {
  run: Run;
  belief: Belief;
}

export const sameAmount = (a: number, b: number) =>
  Math.abs(a - b) <= Math.max(Math.min(a, b) * 0.01, Math.min(50, Math.min(a, b) * 0.05));

/** Yearly prices creep up: insurance, property tax, a web domain. */
const similarAmount = (a: number, b: number) => Math.max(a, b) <= Math.min(a, b) * 1.15;

/** Digits only, long, and not a phone number. */
const longNumbers = (text: string) =>
  text.split(/\s+/).filter((word) => /^\d{9,}$/.test(word) && !/^1?[2-9]\d{2}[2-9]\d{6}$/.test(word));
const wordsIn = (text: string) =>
  new Set(text.toUpperCase().split(/[^A-Z]+/).filter((word) => word.length > 2).map((word) => word.slice(0, 6)));

function toItems(purchases: Purchase[]): Item[] {
  const seen = new Map<string, number>();
  for (const { description } of purchases)
    for (const number of new Set(longNumbers(description))) seen.set(number, (seen.get(number) ?? 0) + 1);
  return purchases.map((purchase) => ({
    purchase,
    // A number on one charge only is a receipt. One that comes back is an account.
    account: longNumbers(purchase.description).find((number) => seen.get(number)! > 1) ?? null,
    words: wordsIn(purchase.description),
    like: readsLike(purchase),
  }));
}

/** 0 when one bank text holds every word of the other, 1 when they share none. */
function textGap(a: Set<string>, b: Set<string>) {
  const shared = [...a].filter((word) => b.has(word)).length;
  return 1 - shared / Math.max(1, Math.min(a.size, b.size));
}

/** How badly a charge fits as the next one in a run, or null when it can't be. */
function misfit(last: Item, next: Item, off: number, rhythm: Rhythm, known: boolean): number | null {
  const { slack, months = 0 } = rhythms[rhythm];
  const a = last.purchase;
  const b = next.purchase;
  const sameAccount = !!last.account && last.account === next.account;
  if (last.account && next.account && !sameAccount) return null;
  const same = sameAmount(a.cents, b.cents);
  const ratio = Math.max(a.cents, b.cents) / Math.max(1, Math.min(a.cents, b.cents));
  const trusted = sameAccount || known || (months >= 6 && similarAmount(a.cents, b.cents));
  if (!same && (ratio > (trusted ? 4 : 2.5) || (!trusted && off > 4))) return null;
  return (
    off / slack +
    (same ? 0 : 0.5 + Math.log(ratio)) +
    (sameAccount ? -1 : 0) +
    (a.paidFrom === b.paidFrom ? 0 : 0.5) +
    textGap(last.words, next.words)
  );
}

function follow(items: Item[], start: number, rhythm: Rhythm, known: boolean): Run {
  const { slack, months = 0 } = rhythms[rhythm];
  const run: Run = { items: [items[start]], rhythm, off: [], skipped: 0 };
  let at = start;
  for (;;) {
    const dates = run.items.map((item) => item.purchase.date);
    const { date } = items[at].purchase;
    let best: { index: number; cost: number; off: number; missed: number } | null = null;
    // An import can miss a month or two, so look up to three turns ahead.
    for (let missed = 0; missed <= (months >= 6 ? 0 : 2); missed++) {
      // Some charges keep a day of the month. Others drift and count from the last one.
      const usual = dateAfter(dates, rhythm);
      const counted = months ? addMonths(date, months * (missed + 1)) : usual;
      for (let i = at + 1; i < items.length; i++) {
        const late = [usual, counted].map((expected) => daysBetween(expected, items[i].purchase.date));
        if (Math.min(...late) > slack) break;
        const off = Math.min(...late.map(Math.abs));
        if (off > slack) continue;
        const cost = misfit(items[at], items[i], off, rhythm, known);
        if (cost !== null && (!best || cost + missed * 2 < best.cost)) best = { index: i, cost: cost + missed * 2, off, missed };
      }
      dates.push(usual);
    }
    if (!best) return run;
    run.items.push(items[best.index]);
    run.off.push(best.off);
    run.skipped += best.missed;
    at = best.index;
  }
}

const shareOf = ({ items }: Pick<Run, "items">, alike: (a: number, b: number) => boolean) =>
  items.slice(1).filter((item, i) => alike(items[i].purchase.cents, item.purchase.cents)).length / (items.length - 1);
const isSteady = (run: Run) => shareOf(run, sameAmount) >= 0.6;

const isBiller = (fact: MerchantFact | null, like: Item["like"]) =>
  fact ? fact.bills === "always" : like === "bill" || like === "subscription";
const shopNeeds = 6;

/**
 * Someone paid most weeks always has a payment near any date, so one a month or a
 * year apart proves nothing. A few plans at the same price are fine. Looks at everything they were paid, not only what's left.
 */
function isCrowded({ items: mine, rhythm }: Run, everything: Item[]) {
  const { months } = rhythms[rhythm];
  if (!months) return false;
  const first = mine[0].purchase.date;
  const last = mine[mine.length - 1].purchase;
  const near = everything.filter(
    ({ purchase }) => purchase.date >= first && purchase.date <= last.date && similarAmount(purchase.cents, last.cents),
  );
  return near.length > mine.length && near.length > daysBetween(first, last.date) / (months === 1 ? 10 : 25);
}

/** Could this run be a coincidence? A busy shop makes plenty of those. */
function believe(run: Run, items: Item[], everything: Item[], fact: MerchantFact | null): Belief | null {
  const { items: mine, rhythm, off, skipped } = run;
  const count = mine.length;
  if (count < 2 || isCrowded(run, everything)) return null;
  const { needs, months = 0 } = rhythms[rhythm];
  const first = mine[0].purchase.date;
  const { account, like, purchase: last } = mine[count - 1];
  const during = items.filter(
    ({ purchase, account: other }) =>
      purchase.date >= first && purchase.date <= last.date && (!account || !other || account === other),
  );
  const alike = during.filter(({ purchase }) =>
    mine.some((item) => sameAmount(item.purchase.cents, purchase.cents)),
  );
  const steady = isSteady(run);
  if (skipped > (steady ? count / 3 : (count - 1) / 4)) return null;
  const late = median(off);
  /** How much of what this merchant charged in that time the run explains. */
  const share = count / during.length;
  const bills = isBiller(fact, like);

  // Buying the same lunch twice isn't a pattern. At a shop it takes a long, exact run.
  if (like === "shop" && !bills && !(steady && count >= shopNeeds && late <= 2 && count / alike.length >= 0.7)) return null;

  // Once or twice a year leaves little to go on, so the date and price must match closely.
  if (months >= 6) {
    const similar = shareOf(run, similarAmount) === 1;
    const big = last.cents >= 10_000;
    if (count === 2) {
      if (steady && late <= (bills ? 10 : 3)) return months === 12 || bills ? "sure" : null;
      return similar && late <= 10 && (bills || (big && months === 12)) ? "maybe" : null;
    }
    if (bills || (similar && late <= (big ? 12 : 3))) return "sure";
    return share >= 0.6 && late <= 7 ? "sure" : null;
  }

  if (count < needs && !months) return null;
  if (count < needs) {
    // Two yearly plans bought three months apart aren't one quarterly bill.
    if (fact?.longer && last.cents >= fact.longer.from) return null;
    return (steady || bills) && share >= 0.6 ? "maybe" : null;
  }
  if (bills) return steady || share >= 0.4 ? "sure" : "maybe";
  // With only a few charges, they have to land close to the day.
  if (count < needs + 3 && late > 4) return null;
  if (steady && (share >= 0.5 || (count >= 5 && late <= 2 && count / alike.length >= 0.7))) return "sure";
  // The amount moves, but nothing else about it does.
  if (share < 0.7 || count < 4) return null;
  return count >= 6 && late <= 3 ? "sure" : "maybe";
}

/** Certain ones before guesses, then the longest. */
const strength = ({ run: { off, rhythm, skipped, ...run }, belief }: Found) =>
  (belief === "sure" ? 1_000 : 0) +
  off.reduce((sum, days) => sum + 1 - days / rhythms[rhythm].slack / 2, 0) *
    (shareOf(run, sameAmount) >= 0.6 ? 1 : 0.8) -
  skipped * 0.7;

function findRuns(items: Item[], fact: MerchantFact | null) {
  const found: Found[] = [];
  const { like } = items[items.length - 1];
  const known = isBiller(fact, like);
  // At a shop, only an amount that keeps coming back can turn out to be a plan.
  const cameBack = (item: Item) =>
    items.filter((other) => sameAmount(item.purchase.cents, other.purchase.cents)).length >= shopNeeds;
  let left = like === "shop" && !known ? items.filter(cameBack) : items;
  while (left.length > 1) {
    let best: Found | null = null;
    for (const rhythm of Object.keys(rhythms) as Rhythm[])
      for (let start = 0; start < left.length - 1; start++) {
        const run = follow(left, start, rhythm, known);
        const belief = believe(run, left, items, fact);
        if (belief && (!best || strength({ run, belief }) > strength(best))) best = { run, belief };
      }
    if (!best) break;
    found.push(best);
    const taken = new Set(best.run.items);
    left = left.filter((item) => !taken.has(item));
  }
  return { found, left };
}

/** Fixed when most charges match the one before. A few price changes are fine. */
function priceOf(purchases: Purchase[], fact: MerchantFact | null): Price {
  if (fact?.price) return fact.price;
  const pairs = purchases.slice(1).map((p, i) => sameAmount(purchases[i].cents, p.cents));
  return pairs.length && pairs.filter(Boolean).length / pairs.length >= 0.5 ? "fixed" : "varies";
}

export function findStreams(purchases: Purchase[], facts = merchantFacts): Stream[] {
  const groups = new Map<string, { fact: MerchantFact | null; purchases: Purchase[] }>();
  for (const purchase of [...purchases].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const fact = factFor(`${purchase.merchant} ${purchase.description}`, facts);
    // PayPal isn't who was paid.
    const payee = fact ? null : payeeOf(purchase.description);
    const key = fact?.id ?? (payee ? `payee:${payee}` : `merchant:${purchase.merchantKey}`);
    const group = groups.get(key) ?? { fact, purchases: [] };
    group.purchases.push(purchase);
    groups.set(key, group);
  }

  return [...groups].flatMap(([key, { fact, purchases: all }]) => {
    const isLonger = ({ cents }: Purchase) => !!fact?.longer && cents >= fact.longer.from;
    const rhythmOf = (purchase: Purchase) => (isLonger(purchase) ? fact!.longer!.rhythm : (fact?.rhythm ?? null));
    const unproven = (some: Purchase[]): Stream => ({
      key,
      fact,
      purchases: some,
      price: priceOf(some, fact),
      rhythm: rhythmOf(some[some.length - 1]),
      rhythmSure: false,
    });
    if (fact?.bills === "never") return [unproven(all)];

    const { found, left } = findRuns(toItems(all), fact);
    const streams = found
      .map(({ run, belief }): Stream => {
        const mine = run.items.map((item) => item.purchase);
        return { key, fact, purchases: mine, price: priceOf(mine, fact), rhythm: run.rhythm, rhythmSure: belief === "sure" };
      })
      .sort((a, b) => a.purchases[0].date.localeCompare(b.purchases[0].date) || a.purchases[0].id - b.purchases[0].id);

    // What fits no run. From a company that only bills on a schedule, it's a plan we can't time yet.
    const end = streams.map((stream) => stream.purchases[stream.purchases.length - 1].date).sort().pop() ?? "";
    const rest = left.map((item) => item.purchase);
    const newer = rest.filter((purchase) => purchase.date > end);
    if (fact?.bills === "always") {
      const newest = all[all.length - 1].date;
      streams.push(...rest.filter((p) => isLonger(p) && daysBetween(p.date, newest) < 395).map((p) => unproven([p])));
      const others = newer.filter((purchase) => !isLonger(purchase));
      if (others.length) streams.push(unproven(sinceGap(others, rhythmOf(others[others.length - 1]))));
    } else streams.push(...newer.map((purchase) => unproven([purchase])));
    return withKeys(key, streams);
  });
}

/** The charges since the last long silence. A trip two years ago has nothing to do with today's plan. */
function sinceGap(purchases: Purchase[], rhythm: Rhythm | null) {
  if (!rhythm) return purchases;
  const { days, slack } = rhythms[rhythm];
  let from = purchases.length - 1;
  while (from > 0 && daysBetween(purchases[from - 1].date, purchases[from].date) <= days + slack) from--;
  return purchases.slice(from);
}

/** The oldest keeps the plain key, so a second plan showing up doesn't rename the first. */
function withKeys(key: string, streams: Stream[]) {
  const used = new Set<string>();
  return streams.map((stream, i) => {
    let own = i ? `${key}@${stream.purchases[0].cents}` : key;
    while (used.has(own)) own += "+";
    used.add(own);
    return { ...stream, key: own };
  });
}
