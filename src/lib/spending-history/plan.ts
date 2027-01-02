import { calculateEnvelopeHistory, groupEnvelopeHistory, type EnvelopeAnalysis, type HistoryRange } from "../envelope-planning-history";
import type { Coverage } from "./coverage";
import { monthlySpending, sum, type LedgerEntry, type LedgerEnvelope, type SpendingLedger } from "./ledger";

export interface PlanRow {
  envelope: LedgerEnvelope;
  /** From the Envelopes page's own calculation, in dollars. */
  analysis: EnvelopeAnalysis;
  /** Cents for each month in the range. Null when a month doesn't count. */
  months: (number | null)[];
}

export interface PlanCheck {
  range: HistoryRange;
  /** Everyday envelopes together, oldest month first. Spent is null when the month doesn't count. */
  months: { month: number; spent: number | null }[];
  plan: number;
  counted: number;
  over: number;
  /** An average month, and how far the months that went over went. */
  average: number;
  averageOver: number;
  rows: PlanRow[];
  /** An average month of spending this plan doesn't cover. */
  outside: { unassigned: number; archived: number; planned: number };
}

/** Yearly costs, reserves and goals aren't spent evenly, so a monthly amount can't be over or under. */
export const everyday = (envelope: LedgerEnvelope) => envelope.type === "monthly" && !envelope.goal && !envelope.archived;

/** The Envelopes page's analysis, leaving out months that are missing or unfinished. */
export function analyzeEnvelopes(
  ledger: SpendingLedger, { states }: Coverage, range: HistoryRange,
  envelopes: LedgerEnvelope[] = ledger.envelopes, entries: LedgerEntry[] = ledger.entries,
) {
  const offset = ledger.months.length - 13;
  // Entries always point into the original ledger, even for a report on just one envelope.
  const started = new Set<number>();
  for (const [, month, , at] of entries)
    if (month < offset && at >= 0) started.add(ledger.envelopes[at].id);
  const histories = groupEnvelopeHistory(
    ledger.budgetId,
    ledger.months.slice(offset),
    envelopes.map((e) => ({ id: e.id, created_at: e.created, is_system: false, is_buffer: false, is_archived: e.archived, prior: started.has(e.id) ? [{ id: 0 }] : [] })),
    entries.flatMap(([id, month, day, envelope, , cents]) => (envelope < 0 || month < offset ? [] : [{
      category_id: ledger.envelopes[envelope].id, transaction_id: id, amount: Math.abs(cents) / 100,
      transactions: { date: `${ledger.months[month]}-${String(day).padStart(2, "0")}`, description: "", transaction_type: cents < 0 ? "income" : "expense", budget_account_id: ledger.budgetId },
    }])),
  );
  return new Map(envelopes.flatMap((envelope): [number, EnvelopeAnalysis][] => {
    const found = histories[envelope.id];
    if (!found) return [];
    const history = found.history.map((entries, i) => (i < 12 && states[offset + i] !== "counted" ? null : entries));
    return [[envelope.id, calculateEnvelopeHistory(
      { type: envelope.type, plan: envelope.monthly / 100, target: envelope.target === null ? null : envelope.target / 100, goal: envelope.goal, available: envelope.balance / 100 },
      { ...found, history }, range, true,
    )]];
  }));
}

export function planCheck(ledger: SpendingLedger, coverage: Coverage, range: HistoryRange): PlanCheck {
  const complete = ledger.months.length - 1;
  const window = Array.from({ length: range }, (_, i) => complete - range + i);
  const counts = (month: number) => coverage.states[month] === "counted";
  const used = window.filter(counts);
  const average = (months: number[]) => used.length ? Math.round(sum(used.map((m) => months[m])) / used.length) : 0;
  const spending = ledger.months.map(() => 0), unassigned = ledger.months.map(() => 0);
  const archived = ledger.months.map(() => 0), planned = ledger.months.map(() => 0);
  const envelopes = ledger.envelopes.filter(everyday);
  const entries: LedgerEntry[] = [];
  for (const entry of ledger.entries) {
    const [, month, , at, , amount] = entry;
    if (at < 0) unassigned[month] += amount;
    else if (ledger.envelopes[at].archived) archived[month] += amount;
    else if (!everyday(ledger.envelopes[at])) planned[month] += amount;
    else {
      spending[month] += amount;
      entries.push(entry);
    }
  }
  const plan = sum(envelopes.map((e) => e.monthly));
  const over = used.map((m) => spending[m] - plan).filter((gap) => gap > 0);

  const analyses = analyzeEnvelopes(ledger, coverage, range, envelopes, entries);
  const rows = envelopes.map((envelope): PlanRow => {
    const analysis = analyses.get(envelope.id)!;
    return { envelope, analysis, months: analysis.series.map((value) => (value === null ? null : Math.round(value * 100))) };
  });
  const rank = ({ analysis: { rec } }: PlanRow) => ["up", "down", "hold", "none"].indexOf(rec);
  rows.sort((a, b) => rank(a) - rank(b) || Math.abs(b.analysis.delta ?? 0) - Math.abs(a.analysis.delta ?? 0) || b.analysis.over - a.analysis.over || a.envelope.name.localeCompare(b.envelope.name));

  return {
    range, plan, rows,
    months: window.map((month) => ({ month, spent: counts(month) ? spending[month] : null })),
    counted: used.length, over: over.length,
    average: average(spending),
    averageOver: over.length ? Math.round(sum(over) / over.length) : 0,
    outside: {
      unassigned: average(unassigned),
      archived: average(archived),
      planned: average(planned),
    },
  };
}

export interface YearProgress {
  envelope: LedgerEnvelope;
  yearly: number;
  spent: number;
  left: number;
  /** All of last year, or null when some of it isn't in the history. */
  lastYear: number | null;
  /** What's still needed beyond the money already in the envelope, if the rest of the amount gets spent. */
  short: number;
}

/** A yearly cost this calendar year, against the amount set for the year. */
export function yearProgress(ledger: SpendingLedger, { states }: Coverage, envelope: LedgerEnvelope): YearProgress {
  const at = ledger.envelopes.indexOf(envelope), months = monthlySpending(ledger, (e) => e[3] === at);
  const year = Number(ledger.asOf.slice(0, 4)), during = (y: number) => ledger.months.flatMap((m, i) => (Number(m.slice(0, 4)) === y ? [i] : []));
  const before = during(year - 1), yearly = envelope.yearly ?? envelope.monthly * 12, spent = sum(during(year).map((m) => months[m]));
  const left = Math.max(0, yearly - spent);
  return {
    envelope, yearly, spent, left,
    lastYear: before.length === 12 && before.every((m) => states[m] === "counted") ? sum(before.map((m) => months[m])) : null,
    short: Math.max(0, left - Math.max(0, envelope.balance)),
  };
}

export const yearlyEnvelopes = (ledger: SpendingLedger) => ledger.envelopes.filter((e) => e.type === "annual" && !e.goal && !e.archived);
