import type { Coverage } from "./coverage";
import { median, monthlySpending, sum, type LedgerEntry, type SpendingLedger } from "./ledger";

export const trendRanges = [3, 6, 12] as const;
export type TrendRange = (typeof trendRanges)[number];
/** The same months a year earlier, or the months right before. */
export type Against = "year" | "before";

export interface TrendWindow {
  range: TrendRange;
  against: Against;
  /** Positions in the ledger's months, oldest first. Only months that count. */
  recent: number[];
  earlier: number[];
}

/** The months to compare, or null when there isn't enough history on both sides. */
export function trendWindow({ states, last }: Coverage, range: TrendRange, against: Against): TrendWindow | null {
  const slots = Array.from({ length: range }, (_, i) => last - range + 1 + i);
  const back = against === "year" ? 12 : range;
  const counts = (month: number) => states[month] === "counted";
  // A year apart, a month missing on one side has to go from both, or the seasons stop matching.
  const recent = slots.filter((m) => counts(m) && (against === "before" || counts(m - back)));
  const earlier = (against === "year" ? recent : slots).map((m) => m - back).filter(counts);
  const enough = Math.ceil((range * 2) / 3);
  return recent.length >= enough && earlier.length >= enough ? { range, against, recent, earlier } : null;
}

/** Half a year against the same months last year when there's history for it, so seasons cancel out. */
export function usualWindow(coverage: Coverage): TrendWindow | null {
  return trendWindow(coverage, 6, "year") ?? trendWindow(coverage, 6, "before") ?? trendWindow(coverage, 3, "year") ?? trendWindow(coverage, 3, "before");
}

export interface PurchaseNote {
  id: number;
  month: number;
  day: number;
  merchant: string;
  amount: number;
}

export interface VisitChange {
  /** What moved the total: how often, how much each time, or both. */
  cause: "often" | "each" | "both";
  /** Purchases a month, and cents each. */
  visitsBefore: number;
  visitsNow: number;
  eachBefore: number;
  eachNow: number;
}

export interface TrendRow {
  key: string;
  name: string;
  /** Null for spending with no envelope. Undefined in a list of merchants. */
  envelopeId?: number | null;
  archived: boolean;
  groupId: number | null;
  /** Cents in an average month. */
  before: number;
  now: number;
  change: number;
  /** Null when there was nothing to compare with. */
  percent: number | null;
  /** The purchase behind most of the change, when it isn't really a trend. */
  once: PurchaseNote | null;
  /** The month it first or last showed up, when one side has nothing. */
  since: number | null;
  until: number | null;
  visits: VisitChange | null;
  /** The merchants behind most of an envelope's change, and what each adds to it. */
  drivers: { name: string; change: number; visits: VisitChange | null }[];
  months: number[];
}

export interface Trends {
  window: TrendWindow;
  total: { before: number; now: number; change: number; percent: number | null; months: number[] };
  up: TrendRow[];
  down: TrendRow[];
  once: TrendRow[];
  /** How many others stayed about the same. */
  steady: number;
}

const percentOf = (change: number, before: number) => (before > 0 ? Math.round((change / before) * 100) : null);

function visitChange(recent: LedgerEntry[], earlier: LedgerEntry[], { recent: now, earlier: then }: TrendWindow): VisitChange | null {
  const bought = (entries: LedgerEntry[]) => entries.filter((e) => e[5] > 0);
  const a = bought(earlier), b = bought(recent);
  if (!a.length || !b.length) return null;
  const visitsBefore = a.length / then.length, visitsNow = b.length / now.length;
  const eachBefore = sum(a.map((e) => e[5])) / a.length, eachNow = sum(b.map((e) => e[5])) / b.length;
  const often = (visitsNow - visitsBefore) * eachBefore, each = (eachNow - eachBefore) * visitsNow, change = often + each;
  const share = change ? often / change : 0.5;
  return { cause: share >= 0.7 ? "often" : share <= 0.3 ? "each" : "both", visitsBefore, visitsNow, eachBefore: Math.round(eachBefore), eachNow: Math.round(eachNow) };
}

/**
 * A change worth listing is at least $10 a month, and either a tenth of what it was or well past
 * the usual month-to-month swing. That second part catches a large bill that went up 4%.
 */
function worthListing(change: number, before: number, recent: number[], earlier: number[]) {
  if (Math.abs(change) < 1000) return false;
  if (Math.abs(change) >= before * 0.1) return true;
  const now = median(recent), then = median(earlier), shift = Math.abs(now - then);
  const swing = (months: number[], middle: number) => median(months.map((n) => Math.abs(n - middle)));
  return shift >= 1000 && shift > 3 * Math.max(swing(recent, now), swing(earlier, then));
}

export function spendingTrends(ledger: SpendingLedger, window: TrendWindow, by: "envelope" | "merchant"): Trends {
  const now = new Set(window.recent), then = new Set(window.earlier);
  const average = (months: number[], used: number[]) => Math.round(sum(used.map((m) => months[m])) / used.length);
  const field = by === "envelope" ? 3 : 4;
  const groups = new Map<number, LedgerEntry[]>();
  for (const entry of ledger.entries) {
    if (!groups.has(entry[field])) groups.set(entry[field], []);
    groups.get(entry[field])!.push(entry);
  }

  const rows: TrendRow[] = [];
  let steady = 0;
  for (const [at, entries] of groups) {
    const months = ledger.months.map(() => 0);
    for (const entry of entries) months[entry[1]] += entry[5];
    const recent = entries.filter((e) => now.has(e[1])), earlier = entries.filter((e) => then.has(e[1]));
    if (!recent.length && !earlier.length) continue;
    const a = average(months, window.earlier), b = average(months, window.recent), change = b - a;
    if (!worthListing(change, Math.max(0, a), window.recent.map((m) => months[m]), window.earlier.map((m) => months[m]))) {
      steady++;
      continue;
    }

    // How far the largest purchase stands above the next one. Regular bills don't stand out at all.
    let largest: LedgerEntry | undefined, next = 0;
    for (const entry of change > 0 ? recent : earlier) {
      if (entry[5] > (largest?.[5] ?? 0)) {
        next = largest?.[5] ?? 0;
        largest = entry;
      } else next = Math.max(next, entry[5]);
    }
    const extra = largest ? (largest[5] - next) / (change > 0 ? window.recent : window.earlier).length : 0;
    const once = largest && Math.abs(change) - extra < Math.abs(change) / 2 ? largest : null;

    const envelope = by === "envelope" ? ledger.envelopes[at] : undefined, merchant = by === "merchant" ? ledger.merchants[at] : undefined;
    const active = (list: LedgerEntry[]) => list.filter((e) => e[5] > 0).map((e) => e[1]);
    rows.push({
      key: `${by}:${at}`,
      name: envelope?.name ?? merchant?.name ?? "No envelope",
      ...(by === "envelope" ? { envelopeId: envelope?.id ?? null } : {}),
      archived: !!envelope?.archived,
      groupId: merchant?.groupId ?? null,
      before: a, now: b, change, percent: percentOf(change, a),
      once: once && { id: once[0], month: once[1], day: once[2], merchant: ledger.merchants[once[4]].name, amount: once[5] },
      since: earlier.length ? null : Math.min(...active(recent)),
      until: recent.length ? null : Math.max(...active(earlier)),
      visits: by === "merchant" ? visitChange(recent, earlier, window) : null,
      drivers: by === "envelope" ? driversOf(ledger, recent, earlier, window, change) : [],
      months,
    });
  }

  rows.sort((x, y) => Math.abs(y.change) - Math.abs(x.change) || x.name.localeCompare(y.name));
  const all = monthlySpending(ledger), before = average(all, window.earlier), current = average(all, window.recent);
  return {
    window,
    total: { before, now: current, change: current - before, percent: percentOf(current - before, before), months: all },
    up: rows.filter((r) => !r.once && r.change > 0),
    down: rows.filter((r) => !r.once && r.change < 0),
    once: rows.filter((r) => r.once),
    steady,
  };
}

/** Up to two merchants that each explain at least a quarter of the change. */
function driversOf(ledger: SpendingLedger, recent: LedgerEntry[], earlier: LedgerEntry[], window: TrendWindow, change: number) {
  const merchants = new Map<number, { recent: LedgerEntry[]; earlier: LedgerEntry[] }>();
  for (const [side, entries] of [["recent", recent], ["earlier", earlier]] as const)
    for (const entry of entries) {
      if (!merchants.has(entry[4])) merchants.set(entry[4], { recent: [], earlier: [] });
      merchants.get(entry[4])![side].push(entry);
    }
  return [...merchants].map(([at, sides]) => ({
    name: ledger.merchants[at].name,
    change: Math.round(sum(sides.recent.map((e) => e[5])) / window.recent.length - sum(sides.earlier.map((e) => e[5])) / window.earlier.length),
    visits: visitChange(sides.recent, sides.earlier, window),
  }))
    .filter((driver) => driver.change / change >= 0.25)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, 2);
}
