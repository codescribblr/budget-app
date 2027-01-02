import type { Coverage } from "./coverage";
import { daysIn, median, type SpendingLedger } from "./ledger";

export interface PaceEnvelope {
  id: number | null;
  name: string;
  now: number;
  usual: number;
  /** Money left in it today. Null when the spending has no envelope. */
  balance: number | null;
  archived: boolean;
}

export type SpendingPace =
  /** Fewer than three complete months to compare with. */
  | { status: "history"; months: number }
  /** Nothing recorded this month, or nothing for a while. */
  | { status: "quiet"; latest: string | null }
  | {
      status: "ready";
      /** The day it's compared through. Earlier than today when the newest transaction is old. */
      day: number;
      behind: boolean;
      verdict: "early" | "faster" | "usual" | "slower";
      now: number;
      usual: number;
      low: number;
      high: number;
      /** The months it's compared with, and how many had already reached this much by then. */
      compared: number[];
      reached: number;
      usualMonth: number;
      finish: { low: number; middle: number; high: number };
      /** Every envelope with spending this month or in those. */
      envelopes: PaceEnvelope[];
      points: { day: number; now: number | null; usual: number; low: number; high: number }[];
      ahead: PaceEnvelope[];
      waiting: PaceEnvelope[];
    };

const LATEST_IS_OLD = 3;
const TOO_EARLY = 5;

/** This month against the middle of up to six recent months, by the same day. All in cents. */
export function spendingPace(ledger: SpendingLedger, coverage: Coverage, envelopeId: number | null = null): SpendingPace {
  const current = ledger.months.length - 1, month = ledger.months[current], today = Number(ledger.asOf.slice(8));
  const compared = coverage.states.flatMap((state, i) => (state === "counted" ? [i] : [])).slice(-6);
  if (compared.length < 3) return { status: "history", months: compared.length };
  const { latest } = ledger.recorded;
  const old = !latest || (Date.parse(ledger.asOf) - Date.parse(latest)) / 86400000 > LATEST_IS_OLD;
  if (latest?.slice(0, 7) !== month && (old || today >= TOO_EARLY)) return { status: "quiet", latest };
  const day = old ? Number(latest!.slice(8)) : today, length = daysIn(month);

  const only = envelopeId === null ? null : ledger.envelopes.findIndex((e) => e.id === envelopeId);
  // Count each entry once. A short month's final point includes the rest of longer months.
  const daily = ledger.months.map(() => Array<number>(length + 1).fill(0));
  const groups = new Map<number, number[]>();
  for (const [, m, date, at, , amount] of ledger.entries) {
    if (only !== null && at !== only) continue;
    const d = Math.min(date, length);
    daily[m][d] += amount;
    // Keep the envelope even when all of its purchases are later in the month.
    if (!groups.has(at)) groups.set(at, ledger.months.map(() => 0));
    if (d <= day) groups.get(at)![m] += amount;
  }
  for (const totals of daily)
    for (let d = 1; d <= length; d++) totals[d] += totals[d - 1];
  const by = (d: number) => compared.map((m) => daily[m][d]);

  const now = daily[current][day], then = by(day), usual = median(then), months = by(length);
  const rest = months.map((total, i) => total - then[i]);
  const close = Math.max(2500, usual * 0.1);
  const verdict = day < TOO_EARLY ? "early" : now - usual > close ? "faster" : usual - now > close ? "slower" : "usual";

  const regular = new Set<PaceEnvelope>();
  const envelopes = [...groups].map(([at, totals]): PaceEnvelope => {
    const envelope = ledger.envelopes[at], then = compared.map((m) => totals[m]);
    const row = { id: envelope?.id ?? null, name: envelope?.name ?? "No envelope", archived: !!envelope?.archived, balance: envelope?.balance ?? null, now: totals[current], usual: median(then) };
    if (then.every((value) => value >= row.usual / 2)) regular.add(row);
    return row;
  });

  return {
    status: "ready", day, behind: day < today, verdict, now, usual, low: Math.min(...then), high: Math.max(...then), compared,
    reached: then.filter((value) => value >= now).length,
    usualMonth: median(months),
    finish: { low: now + Math.min(...rest), middle: now + median(rest), high: now + Math.max(...rest) },
    points: Array.from({ length }, (_, i) => {
      const d = i + 1, values = by(d);
      return { day: d, now: d <= day ? daily[current][d] : null, usual: median(values), low: Math.min(...values), high: Math.max(...values) };
    }),
    ahead: envelopes.filter((e) => e.now - e.usual >= Math.max(1000, e.usual * 0.1)).sort((a, b) => b.now - b.usual - (a.now - a.usual)).slice(0, 4),
    envelopes,
    // Bills that were always here by now, and have barely started.
    waiting: envelopes.filter((e) => regular.has(e) && !e.archived && e.usual >= 2500 && e.now <= e.usual / 4).sort((a, b) => b.usual - b.now - (a.usual - a.now)).slice(0, 3),
  };
}
