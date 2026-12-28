import { daysBetween } from "./schedule";
import type { DateOnly, Purchase } from "./types";

export const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** The charge from about a year before this date. */
export const yearBefore = (purchases: Purchase[], date: DateOnly) =>
  purchases
    .filter((p) => Math.abs(daysBetween(p.date, date) - 365) <= 20)
    .sort((a, b) => Math.abs(daysBetween(a.date, date) - 365) - Math.abs(daysBetween(b.date, date) - 365))[0];

export interface Usual {
  cents: number;
  /** How far this bill normally lands from its usual amount. */
  wobble: number;
  lastYear: Purchase | undefined;
}

/**
 * What a bill that varies should come to on a date, from the charges before it.
 *
 * With a year of history: the same time last year, scaled by how this year has
 * been running against last year. So a normal winter bill isn't a surprise, and
 * a rate increase is only a surprise once. Without it: the middle of the last six.
 */
export function usualAmount(before: Purchase[], date: DateOnly): Usual {
  const recent = before.slice(-6);
  const middle = median(recent.map((p) => p.cents));
  const lastYear = yearBefore(before, date);
  const pairs = recent.flatMap((p) => {
    const then = yearBefore(before, p.date);
    return then ? [[p.cents, then.cents]] : [];
  });
  if (!lastYear || pairs.length < 3)
    return { cents: Math.round(middle), wobble: median(recent.map((p) => Math.abs(p.cents - middle))), lastYear };
  const pace = Math.min(1.5, Math.max(0.7, median(pairs.map(([now, then]) => now / then))));
  return {
    cents: Math.round(lastYear.cents * pace),
    wobble: median(pairs.map(([now, then]) => Math.abs(now - then * pace))),
    lastYear,
  };
}

/** The price a fixed charge has settled on. One odd month doesn't change it. */
export function settledPrice(before: Purchase[]) {
  const recent = before.slice(-3).map((p) => p.cents);
  const count = (cents: number) => recent.filter((other) => other === cents).length;
  return recent.reduceRight((best, cents) => (count(cents) > count(best) ? cents : best));
}
