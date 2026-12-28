import { settledPrice, usualAmount, yearBefore, median } from "./amounts";
import { addDays, daysBetween, weekdayOf } from "./schedule";
import type { Alert, AlertSettings, AlertType, DateOnly, OwnSettings, RecurringCharge } from "./types";

/** PLUG IN HERE: the numbers that decide when an alert is worth sending. All money is in cents. */
export const alertRules = {
  /** Importing old statements must not set off alerts. */
  newChargeDays: 21,
  increased: { atLeast: 50, share: 0.01, wobbles: 3 },
  /** A fixed price that jumps this much counts as significant. */
  bigJump: { atLeast: 2_000, share: 0.4 },
  /** A bill that varies must beat all three: dollars, share of the usual, and its normal wobble. */
  unusual: { atLeast: 2_000, share: 0.2, wobbles: 3, chargesBefore: 3 },
  /** Less history means less certainty, so it takes more to speak up. */
  unusualWithoutLastYear: { atLeast: 2_500, share: 0.3, wobbles: 3, chargesBefore: 3 },
  /**
   * The weekly roundup. If the job misses the day, it can still go out a little
   * late. A yearly charge is also mentioned once this many days ahead.
   */
  roundup: { lateBy: 2, early: 14 },
};

export const defaultSettings: AlertSettings = {
  upcoming: true,
  increased: true,
  unusual: true,
  weekday: 0,
  email: true,
  push: true,
};

/** A choice for one charge wins, so someone can turn the roundup off and still keep one bill in it. */
export const wants = (type: AlertType, settings: AlertSettings, own: OwnSettings = {}) =>
  own[type] ?? settings[type];

/** The week to round up today, or null when it isn't time or this week's already went out. */
export function weekToSend(today: DateOnly, weekday: number, lastRoundup: DateOnly | null): DateOnly | null {
  const late = (weekdayOf(today) - weekday + 7) % 7;
  const weekOf = addDays(today, -late);
  return late > alertRules.roundup.lateBy || (lastRoundup && lastRoundup >= weekOf) ? null : weekOf;
}

/** What the roundup says about this charge, if anything. */
export function upcomingAlert(charge: RecurringCharge, today: DateOnly, weekOf: DateOnly): Alert | null {
  const { nextDate } = charge;
  if (charge.status !== "active" || !nextDate || nextDate < today) return null;
  const days = daysBetween(weekOf, nextDate);
  const { early: ahead } = alertRules.roundup;
  // A window of exactly one week, so it lands in one roundup however the days fall.
  const early = ["yearly", "twice-a-year"].includes(charge.rhythm) && days >= ahead && days < ahead + 7;
  if (days >= 7 && !early) return null;
  return {
    type: "upcoming",
    chargeKey: charge.key,
    name: charge.name,
    occasion: `week:${weekOf}`,
    date: nextDate,
    cents: charge.expectedCents,
    ...(early && { early }),
  };
}

/** Did the latest charge go up? A small rise in a fixed price, or a bill well above its usual. */
export function changeAlert(charge: RecurringCharge, today: DateOnly): Alert | null {
  const before = charge.purchases.slice(0, -1);
  const latest = charge.purchases[charge.purchases.length - 1];
  if (charge.status === "unsure" || !before.length) return null;
  if (daysBetween(latest.date, today) > alertRules.newChargeDays) return null;

  const found = charge.price === "fixed" ? fixedPriceRise(charge) : aboveUsual(charge);
  if (!found) return null;
  const lastTime = before[before.length - 1];
  const lastYear = yearBefore(before, latest.date);
  return {
    type: found.type,
    chargeKey: charge.key,
    name: charge.name,
    occasion: `charge:${latest.id}`,
    date: latest.date,
    cents: latest.cents,
    usualCents: found.usual,
    lastTime: { date: lastTime.date, cents: lastTime.cents },
    lastYear: lastYear && { date: lastYear.date, cents: lastYear.cents },
  };
}

function fixedPriceRise({ purchases }: RecurringCharge): { type: AlertType; usual: number } | null {
  const before = purchases.slice(0, -1);
  const usual = settledPrice(before);
  // Measured against the last charge too, so one increase isn't news again next month.
  const rise = purchases[purchases.length - 1].cents - Math.max(usual, purchases[purchases.length - 2].cents);
  // A price in another currency moves a little every month. A real increase is a step.
  const steps = before.slice(1).map((p, i) => Math.abs(p.cents - before[i].cents));
  const wobble = steps.length ? median(steps) : 0;
  const { atLeast, share, wobbles } = alertRules.increased;
  if (rise < Math.max(atLeast, usual * share, wobble * wobbles)) return null;
  const { bigJump } = alertRules;
  return { type: rise >= Math.max(bigJump.atLeast, usual * bigJump.share) ? "unusual" : "increased", usual };
}

function aboveUsual({ purchases }: RecurringCharge): { type: AlertType; usual: number } | null {
  const before = purchases.slice(0, -1);
  const latest = purchases[purchases.length - 1];
  const usual = usualAmount(before, latest.date);
  const limits = usual.lastYear ? alertRules.unusual : alertRules.unusualWithoutLastYear;
  if (before.length < limits.chargesBefore) return null;
  const rise = latest.cents - usual.cents;
  return rise >= Math.max(limits.atLeast, usual.cents * limits.share, usual.wobble * limits.wobbles)
    ? { type: "unusual", usual: usual.cents }
    : null;
}
