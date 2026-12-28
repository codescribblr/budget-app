import type { PayFrequency } from "@/lib/types";

/** Calendar dates are plain YYYY-MM-DD text here so a time zone can never move a due date. */
const parts = (date: string) => date.split("-").map(Number) as [number, number, number];
const pad = (value: number) => String(value).padStart(2, "0");
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
export const isDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = parts(value);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
};
export const isMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

export function addDays(date: string, days: number) {
  const [year, month, day] = parts(date);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}
export function daysBetween(from: string, to: string) {
  const utc = (date: string) => { const [y, m, d] = parts(date); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}
export function monthsBetween(from: string, to: string) {
  const [fromYear, fromMonth] = from.split("-").map(Number), [toYear, toMonth] = to.split("-").map(Number);
  return (toYear - fromYear) * 12 + toMonth - fromMonth;
}
export function addMonths(month: string, count: number) {
  const [year, value] = month.split("-").map(Number);
  const total = year * 12 + value - 1 + count;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}
/** When a new budget has a whole month behind it. Someone who starts in the last days waits for the next one. */
export function firstLookBack(started: string) {
  return `${addMonths(started.slice(0, 7), Number(started.slice(8, 10)) > 20 ? 2 : 1)}-01`;
}
/** The next time a monthly bill comes due, today included. The 31st means the last day of a short month. */
export function nextDueDate(day: number, today: string) {
  const [year, month, current] = parts(today);
  const dayThisMonth = Math.min(day, daysInMonth(year, month));
  if (dayThisMonth >= current) return `${year}-${pad(month)}-${pad(dayThisMonth)}`;
  const [nextYear, nextMonth] = addMonths(`${year}-${pad(month)}`, 1).split("-").map(Number);
  return `${nextYear}-${pad(nextMonth)}-${pad(Math.min(day, daysInMonth(nextYear, nextMonth)))}`;
}
/** Twice-a-month pay lands on two fixed days, such as the 1st and 16th or the 15th and last day. */
function nextHalfMonth(date: string) {
  const [year, month, day] = parts(date);
  const last = daysInMonth(year, month);
  if (day <= 15) return `${date.slice(0, 7)}-${pad(Math.min(day + 15, last))}`;
  return `${addMonths(date.slice(0, 7), 1)}-${pad(day === last ? 15 : day - 15)}`;
}
/** Roll a pay date forward to the first one after today. */
export function upcomingPayday(date: string, frequency: PayFrequency, today: string): string | null {
  if (!isDate(date)) return null;
  let next = date;
  const [, , day] = parts(date);
  for (let guard = 0; next <= today && guard < 400; guard++) {
    if (frequency === "weekly") next = addDays(next, 7);
    else if (frequency === "bi-weekly") next = addDays(next, 14);
    else if (frequency === "semi-monthly") next = nextHalfMonth(next);
    else {
      const months = frequency === "monthly" ? 1 : frequency === "quarterly" ? 3 : 12;
      const [year, month] = addMonths(next.slice(0, 7), months).split("-").map(Number);
      next = `${year}-${pad(month)}-${pad(Math.min(day, daysInMonth(year, month)))}`;
    }
  }
  return next > today ? next : null;
}
export function parseDay(value: string): number | null {
  const day = Number(value);
  return /^\d{1,2}$/.test(value.trim()) && day >= 1 && day <= 31 ? day : null;
}
export function ordinal(day: number) {
  const tens = day % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ["th", "st", "nd", "rd"][day % 10] ?? "th";
  return `${day}${suffix}`;
}
export const shortDate = (date: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
export const longDate = (date: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
export const monthName = (month: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));
