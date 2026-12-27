import { money } from "@/lib/new-look";
import { median } from "./amounts";
import { daysBetween, rhythms } from "./schedule";
import type { Alert, DateOnly, RecurringCharge } from "./types";

/** The words for every alert and row, so a page and a notification always say the same thing. */
export const dollars = (cents: number) => money(cents / 100);
/** For estimates. Cents would look like a promise. */
export const aboutDollars = (cents: number) => `About $${Math.round(cents / 100).toLocaleString("en-US")}`;

const format = (date: DateOnly, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
export const shortDate = (date: DateOnly) => format(date, { month: "short", day: "numeric" });
export const dayAndDate = (date: DateOnly) => format(date, { weekday: "short", month: "short", day: "numeric" });
export const fullDate = (date: DateOnly) => format(date, { month: "short", day: "numeric", year: "numeric" });
const month = (date: DateOnly) => format(date, { month: "long" });

export function howSoon(date: DateOnly, today: DateOnly) {
  const days = daysBetween(today, date);
  if (days < 0) return "not seen yet";
  return days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}

export function yearlyCents({ purchases, price, expectedCents, rhythm }: RecurringCharge) {
  const { perYear } = rhythms[rhythm];
  if (price === "fixed") return expectedCents * perYear;
  const year = purchases.slice(-perYear).map((p) => p.cents);
  return Math.round(
    year.length >= perYear ? year.reduce((sum, cents) => sum + cents, 0) : median(year) * perYear,
  );
}

const each: Partial<Record<RecurringCharge["rhythm"], string>> = {
  weekly: "a week",
  monthly: "a month",
  yearly: "a year",
};
export const amountEach = (charge: RecurringCharge) =>
  `${dollars(charge.expectedCents)} ${each[charge.rhythm] ?? rhythms[charge.rhythm].label.toLowerCase()}`;

export function alertWords(alert: Alert, charge: RecurringCharge, today: DateOnly) {
  if (alert.type === "upcoming")
    return {
      title: `${alert.name} is due ${howSoon(alert.date, today)}`,
      detail: `${charge.price === "varies" ? "About " : ""}${dollars(alert.cents)} on ${dayAndDate(alert.date)}.`,
    };
  const rise = alert.cents - alert.usualCents!;
  if (charge.price === "fixed") {
    const { perYear } = rhythms[charge.rhythm];
    const yearly = perYear > 1 ? ` That’s ${dollars(rise * perYear)} more a year.` : "";
    return {
      title: `${alert.name} went up ${dollars(rise)}`,
      detail: `Now ${amountEach(charge)}, up from ${dollars(alert.usualCents!)}.${yearly}`,
    };
  }
  const { lastYear, lastTime } = alert;
  const compared = [
    lastYear && alert.cents > lastYear.cents && `${dollars(alert.cents - lastYear.cents)} more than last ${month(lastYear.date)}`,
    lastTime && alert.cents > lastTime.cents && `${dollars(alert.cents - lastTime.cents)} more than the one before`,
  ].filter(Boolean);
  return {
    title: `${alert.name} was higher than usual`,
    detail: `${[`${dollars(alert.cents)} this time`, compared.join(" and ")].filter(Boolean).join(", ")}.`,
  };
}
