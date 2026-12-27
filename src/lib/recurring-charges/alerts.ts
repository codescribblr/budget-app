import { settledPrice, usualAmount, yearBefore, median } from "./amounts";
import { daysBetween } from "./schedule";
import type { Alert, AlertSettings, AlertType, DateOnly, OwnSettings, RecurringCharge, Rhythm } from "./types";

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
  /** A steady monthly charge under this isn't worth a reminder every month. */
  worthReminding: 10_000,
};

export const defaultSettings: AlertSettings = {
  upcoming: true,
  increased: true,
  unusual: true,
  upcomingFor: "useful",
  daysBefore: 3,
  email: true,
  push: true,
};

/** Rare charges are easy to forget and leave time to cancel, so they get more notice. */
export function noticeDays(rhythm: Rhythm, daysBefore: number) {
  if (rhythm === "yearly" || rhythm === "twice-a-year") return Math.max(14, daysBefore);
  return rhythm === "quarterly" ? Math.max(7, daysBefore) : daysBefore;
}

const isUseful = (charge: RecurringCharge) =>
  charge.price === "varies" ||
  charge.expectedCents >= alertRules.worthReminding ||
  !["weekly", "every-2-weeks", "monthly"].includes(charge.rhythm);

export const wants = (type: AlertType, settings: AlertSettings, own: OwnSettings = {}) =>
  own[type] ?? settings[type];

/** Does this person get upcoming reminders for this charge? Turning it on for one charge always counts. */
export const wantsUpcoming = (charge: RecurringCharge, settings: AlertSettings, own: OwnSettings = {}) =>
  own.upcoming ?? (settings.upcoming && (settings.upcomingFor === "all" || isUseful(charge)));

export function upcomingAlert(charge: RecurringCharge, today: DateOnly, daysBefore: number): Alert | null {
  if (charge.status !== "active" || !charge.nextDate) return null;
  const days = daysBetween(today, charge.nextDate);
  if (days < 0 || days > noticeDays(charge.rhythm, daysBefore)) return null;
  return {
    type: "upcoming",
    chargeKey: charge.key,
    name: charge.name,
    occasion: charge.nextDate,
    date: charge.nextDate,
    cents: charge.expectedCents,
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
