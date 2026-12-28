import type { DateOnly, Purchase, Rhythm } from "./types";

const DAY = 86_400_000;
/** The search compares the same few thousand dates millions of times, so each is worked out once. */
function once<From, To>(work: (value: From) => To) {
  const known = new Map<From, To>();
  return (value: From) => {
    const answer = known.get(value) ?? work(value);
    known.set(value, answer);
    return answer;
  };
}
const time = once((date: DateOnly) => Date.parse(`${date}T00:00:00Z`));
const toDate = once((value: number) => new Date(value).toISOString().slice(0, 10));

export const daysBetween = (from: DateOnly, to: DateOnly) =>
  Math.round((time(to) - time(from)) / DAY);
export const addDays = (date: DateOnly, days: number) =>
  toDate(time(date) + days * DAY);

/** 0 is Sunday. */
export const weekdayOf = (date: DateOnly) => new Date(time(date)).getUTCDay();

/** Keeps to the last day of a short month: Jan 31 plus one month is Feb 28. */
export function addMonths(date: DateOnly, months: number, day = Number(date.slice(8))) {
  const [year, month] = date.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return toDate(Date.UTC(year, month - 1 + months, Math.min(day, last)));
}

interface RhythmInfo {
  label: string;
  /** Typical days between charges, and how far off one can be and still count. */
  days: number;
  slack: number;
  months?: number;
  perYear: number;
  /** How late a charge can be before it counts as missed. */
  grace: number;
  /** Charges needed before the rhythm itself is trusted. */
  needs: number;
}
export const rhythms: Record<Rhythm, RhythmInfo> = {
  weekly: { label: "Weekly", days: 7, slack: 2, perYear: 52, grace: 3, needs: 4 },
  "every-2-weeks": { label: "Every 2 weeks", days: 14, slack: 3, perYear: 26, grace: 4, needs: 4 },
  monthly: { label: "Monthly", days: 30.4, slack: 6, months: 1, perYear: 12, grace: 7, needs: 3 },
  "every-2-months": { label: "Every 2 months", days: 60.9, slack: 8, months: 2, perYear: 6, grace: 10, needs: 3 },
  quarterly: { label: "Every 3 months", days: 91.3, slack: 15, months: 3, perYear: 4, grace: 14, needs: 3 },
  "twice-a-year": { label: "Twice a year", days: 182.6, slack: 16, months: 6, perYear: 2, grace: 21, needs: 2 },
  yearly: { label: "Yearly", days: 365.25, slack: 25, months: 12, perYear: 1, grace: 30, needs: 2 },
};

/**
 * How often these dates repeat, or null when they don't. Most gaps must match;
 * the rest may be two or three turns long, because an import can miss a month.
 */
export function findRhythm(dates: DateOnly[]): Rhythm | null {
  const gaps = dates.slice(1).map((date, i) => daysBetween(dates[i], date));
  if (!gaps.length) return null;
  const fits = (gap: number, { days, slack }: RhythmInfo, turns: number) =>
    Math.abs(gap - days * turns) <= slack * (turns > 1 ? 1.5 : 1);
  for (const [rhythm, info] of Object.entries(rhythms) as [Rhythm, RhythmInfo][]) {
    const onTime = gaps.filter((gap) => fits(gap, info, 1)).length;
    if (
      onTime / gaps.length >= 0.75 &&
      gaps.every((gap) => [1, 2, 3].some((turns) => fits(gap, info, turns)))
    )
      return rhythm;
  }
  return null;
}

/** The day of the month a charge usually lands on. The latest wins a tie. */
function usualDay(dates: DateOnly[]) {
  const days = dates.slice(-6).map((date) => Number(date.slice(8)));
  const count = (day: number) => days.filter((other) => other === day).length;
  return days.reduceRight((best, day) => (count(day) > count(best) ? day : best));
}

export function dateAfter(dates: DateOnly[], rhythm: Rhythm): DateOnly {
  const last = dates[dates.length - 1];
  const { months, days } = rhythms[rhythm];
  if (!months) return addDays(last, days);
  // A bill due on the 31st can post on the 1st, so pick the nearest usual day.
  const target = addMonths(last, months);
  const day = usualDay(dates);
  return [-1, 0, 1]
    .map((shift) => addMonths(target, shift, day))
    .reduce((best, date) =>
      Math.abs(daysBetween(target, date)) < Math.abs(daysBetween(target, best)) ? date : best,
    );
}

/**
 * The next charge, and whether this looks stopped. A missed charge only counts
 * when newer purchases came in from the same card or account. Otherwise the
 * budget is just waiting for an import.
 */
export function whatIsNext(
  purchases: Purchase[],
  rhythm: Rhythm,
  dataThrough: DateOnly,
  today: DateOnly,
): { nextDate: DateOnly; stopped: boolean } {
  const { grace, months = 0 } = rhythms[rhythm];
  const missesAllowed = months >= 6 ? 1 : 2;
  const dates = purchases.map((purchase) => purchase.date);
  let nextDate = dateAfter(dates, rhythm);
  let misses = 0;
  while (addDays(nextDate, grace) < today) {
    if (addDays(nextDate, grace) < dataThrough) misses++;
    if (misses >= missesAllowed) return { nextDate, stopped: true };
    dates.push(nextDate);
    nextDate = dateAfter(dates, rhythm);
  }
  return { nextDate, stopped: false };
}
