import { differenceInMonths } from "date-fns";

const relative = new Intl.RelativeTimeFormat("en-US");

export function accountUpdateTime(updatedAt: number, now: number): string | null {
  const minutes = Math.floor((now - updatedAt) / 60_000);
  // Allow a small difference between the device clock and the server.
  if (!Number.isFinite(minutes) || minutes < -1) return null;
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relative.format(-hours, "hour");
  const days = Math.floor(hours / 24);
  if (days < 7) return relative.format(-days, "day");
  const months = differenceInMonths(now, updatedAt);
  if (!months) return relative.format(-Math.floor(days / 7), "week");
  if (months < 12) return relative.format(-months, "month");
  return relative.format(-Math.floor(months / 12), "year");
}
