import { money } from "@/lib/new-look";
import { monthEnd } from "@/lib/spending-history/ledger";

/** Exact amounts for real purchases and totals. Everything here is in cents. */
export const exact = (cents: number) => money(cents / 100);
/** Whole dollars for averages and comparisons, where cents only get in the way. */
export const about = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(Math.round(cents / 100) || 0);
/** For amounts somebody chose, which are usually whole dollars. */
export const tidy = (cents: number) => (cents % 100 ? exact(cents) : about(cents));
export const axis = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(cents / 100);

const date = (value: string, options: Intl.DateTimeFormatOptions) => new Date(`${value}T12:00:00`).toLocaleDateString("en-US", options);
export const monthName = (month: string, style: "long" | "short" = "long") => date(`${month}-01`, { month: style, year: "numeric" });
export const shortMonth = (month: string) => date(`${month}-01`, { month: "short" });
export const dayName = (value: string) => date(value, { month: "long", day: "numeric" });
export const fullDay = (value: string) => date(value, { month: "short", day: "numeric", year: "numeric" });
export const dateOf = (month: string, day: number) => `${month}-${String(day).padStart(2, "0")}`;

/** "May to October 2026" for a run of months, oldest first. */
export function span(months: string[]) {
  const first = months[0], last = months[months.length - 1];
  if (first === last) return monthName(first);
  return `${first.slice(0, 4) === last.slice(0, 4) ? date(`${first}-01`, { month: "long" }) : monthName(first)} to ${monthName(last)}`;
}

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const list = (items: string[]) => new Intl.ListFormat("en-US").format(items);

/** The transactions behind a number. */
export function activity({ start, end, envelope, merchant, type }: {
  start?: string | null;
  end?: string | null;
  envelope?: number | string | null;
  merchant?: { name: string; groupId: number | null } | null;
  type?: "expense" | "income";
}) {
  const query = new URLSearchParams();
  if (start) query.set("startDate", start);
  if (end) query.set("endDate", end);
  if (envelope) query.set("categoryId", String(envelope));
  if (type) query.set("transactionType", type);
  if (merchant?.groupId) query.set("merchantGroupId", String(merchant.groupId));
  else if (merchant) query.set("q", merchant.name);
  return `/new/transactions${query.size ? `?${query}` : ""}`;
}
export const monthActivity = (month: string, more: Omit<Parameters<typeof activity>[0], "start" | "end"> = {}) =>
  activity({ start: `${month}-01`, end: monthEnd(month), ...more });
export const purchase = (id: number) => `/new/transactions?transaction=${id}`;
