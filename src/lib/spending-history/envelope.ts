import type { EnvelopeAnalysis } from "../envelope-planning-history";
import type { Coverage, MonthState } from "./coverage";
import { median, monthlySpending, quantile, sum, type LedgerEnvelope, type SpendingLedger } from "./ledger";
import { analyzeEnvelopes, everyday, yearProgress, type YearProgress } from "./plan";
import type { PurchaseNote } from "./trends";

export const envelopeRanges = [6, 12, 24] as const;
export type EnvelopeRange = (typeof envelopeRanges)[number];

export interface MerchantShare {
  name: string;
  groupId: number | null;
  spent: number;
  count: number;
  /** Of everything spent at merchants that weren't paid back in full. */
  share: number;
  /** First bought from in the last three months, though the envelope is older. */
  fresh: boolean;
}

export interface EnvelopeReport {
  envelope: LedgerEnvelope;
  /** Complete months in the range, then this month so far. */
  months: { month: number; spent: number; state: MonthState | "current" }[];
  /** The first day covered, which is later when the budget's history is shorter. */
  from: string;
  counted: number;
  /** Complete months with spending, and what they all came to. */
  active: number;
  total: number;
  /** A complete month. */
  typical: number;
  average: number;
  low: number;
  high: number;
  spent: number;
  refunds: number;
  purchases: { count: number; typical: number; average: number; largest: PurchaseNote | null };
  merchants: MerchantShare[];
  standouts: PurchaseNote[];
  /** Always from the last six months, as in the plan check, so the two never disagree. */
  analysis: EnvelopeAnalysis | null;
  year: YearProgress | null;
}

/** Everything about one envelope. Archived ones have history, but no plan to change. */
export function envelopeReport(ledger: SpendingLedger, coverage: Coverage, id: number, range: EnvelopeRange): EnvelopeReport | null {
  const at = ledger.envelopes.findIndex((e) => e.id === id);
  if (at < 0) return null;
  const envelope = ledger.envelopes[at], current = ledger.months.length - 1, start = Math.max(0, current - range);
  const all = ledger.entries.filter((e) => e[3] === at), entries = all.filter((e) => e[1] >= start);
  const spending = monthlySpending(ledger, (e) => e[3] === at);
  const opened = Math.min(...all.map((e) => e[1]), current);
  const states = coverage.states.map((state, month): MonthState => (state === "counted" && month < opened ? "before" : state));
  const months = Array.from({ length: current - start + 1 }, (_, i) => start + i).map((month) => ({ month, spent: spending[month], state: month === current ? ("current" as const) : states[month] }));
  const used = months.filter((m) => m.state === "counted").map((m) => m.spent);

  const bought = entries.filter((e) => e[5] > 0).sort((a, b) => b[5] - a[5]), amounts = bought.map((e) => e[5]);
  const note = ([entry, month, day, , merchant, amount]: (typeof bought)[number]): PurchaseNote => ({ id: entry, month, day, merchant: ledger.merchants[merchant].name, amount });
  const typical = median(amounts), upper = quantile(amounts, 0.75);
  const unusual = Math.max(upper + 1.5 * (upper - quantile(amounts, 0.25)), typical * 2, 2500);

  const shares = new Map<number, { spent: number; count: number }>();
  for (const entry of entries) {
    const share = shares.get(entry[4]) ?? { spent: 0, count: 0 };
    share.spent += entry[5];
    if (entry[5] > 0) share.count++;
    shares.set(entry[4], share);
  }
  const paid = sum([...shares.values()].map((s) => Math.max(0, s.spent)));
  const firstSeen = new Map<number, number>();
  for (const entry of all) firstSeen.set(entry[4], Math.min(firstSeen.get(entry[4]) ?? Infinity, entry[1]));

  return {
    envelope, months, from: [`${ledger.months[start]}-01`, ledger.recorded.first ?? ""].sort()[1], counted: used.length,
    active: used.filter((n) => n > 0).length, total: sum(used),
    typical: median(used), average: used.length ? Math.round(sum(used) / used.length) : 0,
    low: used.length ? Math.min(...used) : 0, high: used.length ? Math.max(...used) : 0,
    spent: sum(entries.map((e) => e[5])), refunds: -sum(entries.filter((e) => e[5] < 0).map((e) => e[5])),
    purchases: { count: bought.length, typical, average: bought.length ? Math.round(sum(amounts) / bought.length) : 0, largest: bought.length ? note(bought[0]) : null },
    merchants: [...shares].map(([merchant, share]) => ({
      ...ledger.merchants[merchant], ...share, share: paid > 0 ? Math.max(0, share.spent) / paid : 0,
      fresh: firstSeen.get(merchant)! > current - 3 && opened <= current - 6,
    })).sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name)),
    // With only a few purchases, none of them can be unusual yet.
    standouts: amounts.length < 8 ? [] : bought.filter((e) => e[5] >= unusual).slice(0, 5).map(note),
    analysis: everyday(envelope) ? (analyzeEnvelopes(ledger, coverage, 6, [envelope], all).get(id) ?? null) : null,
    year: envelope.type === "annual" && !envelope.goal && !envelope.archived ? yearProgress(ledger, coverage, envelope) : null,
  };
}
