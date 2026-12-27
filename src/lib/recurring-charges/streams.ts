import { factFor, merchantFacts } from "./merchants";
import { daysBetween, findRhythm, rhythms } from "./schedule";
import type { MerchantFact, Price, Purchase, Rhythm, Stream } from "./types";

const near = (a: number, b: number) =>
  Math.abs(a - b) <= Math.max(50, Math.min(a, b) * 0.01);

/** Does this merchant bill for more than one thing at once? */
const overlaps = (purchases: Purchase[]) =>
  purchases.some((p, i) => i > 0 && daysBetween(purchases[i - 1].date, p.date) < 20);

/**
 * Two things from one merchant are told apart by amount. Each charge joins the
 * closest earlier one, so a small price increase stays with its own history.
 */
function splitByAmount(purchases: Purchase[]): Purchase[][] {
  const groups: Purchase[][] = [];
  for (const purchase of purchases) {
    const last = (group: Purchase[]) => group[group.length - 1].cents;
    const closest = groups
      .filter((group) => Math.abs(last(group) - purchase.cents) <= Math.max(300, last(group) * 0.15))
      .sort((a, b) => Math.abs(last(a) - purchase.cents) - Math.abs(last(b) - purchase.cents))[0];
    if (closest) closest.push(purchase);
    else groups.push([purchase]);
  }
  return groups;
}

/** Fixed when most charges match the one before. A few price changes are fine. */
function priceOf(purchases: Purchase[], fact: MerchantFact | null): Price {
  if (fact?.price) return fact.price;
  const pairs = purchases.slice(1).map((p, i) => near(purchases[i].cents, p.cents));
  return pairs.length && pairs.filter(Boolean).length / pairs.length >= 0.6 ? "fixed" : "varies";
}

export function findStreams(purchases: Purchase[], facts = merchantFacts): Stream[] {
  const groups = new Map<string, { fact: MerchantFact | null; purchases: Purchase[] }>();
  for (const purchase of [...purchases].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const fact = factFor(`${purchase.merchant} ${purchase.description}`, facts);
    const key = fact?.id ?? `merchant:${purchase.merchantKey}`;
    const group = groups.get(key) ?? { fact, purchases: [] };
    group.purchases.push(purchase);
    groups.set(key, group);
  }
  return [...groups].flatMap(([key, group]) => {
    const parts = overlaps(group.purchases) ? splitByAmount(group.purchases) : [group.purchases];
    return parts.map((part): Stream => {
      const seen: Rhythm | null = findRhythm(part.map((p) => p.date));
      const rhythm = seen ?? (part.length === 1 ? (group.fact?.rhythm ?? null) : null);
      return {
        // The first amount keeps a key steady when later prices change.
        key: parts.length > 1 ? `${key}@${part[0].cents}` : key,
        fact: group.fact,
        purchases: part,
        rhythm,
        rhythmSure: !!seen && (part.length >= rhythms[seen].needs || seen === group.fact?.rhythm),
        price: priceOf(part, group.fact),
      };
    });
  });
}
