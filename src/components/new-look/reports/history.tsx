"use client";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { ArrowRight, ChartNoAxesCombined } from "lucide-react";
import { useFeatures } from "@/contexts/FeatureContext";
import { readCoverage, type Coverage, type CoverageNote, type MonthState } from "@/lib/spending-history/coverage";
import { LONGEST_HISTORY, type SpendingLedger } from "@/lib/spending-history/ledger";
import { useBudget } from "../budget-context";
import { useBudgetResource } from "../use-budget-resource";
import { count, dayName, monthName } from "./format";

const SHORT_HISTORY = 6;

/** What the longer views work from. A full read stays loaded, so moving between them is instant. */
export function useSpendingHistory(need: "none" | "recent" | "full") {
  const { today } = useBudget();
  const features = useFeatures();
  const [full, setFull] = useState(need === "full");
  if (need === "full" && !full) setFull(true);
  const on = features.hasPremium && features.isFeatureEnabled("advanced_reporting");
  const access = features.loading ? "checking" : on ? "on" : features.error && !features.features.length ? "unknown" : "off";
  const resource = useBudgetResource<SpendingLedger>(
    access === "on" && need !== "none" ? `/api/reports/spending-history?asOf=${today}&months=${full ? LONGEST_HISTORY : SHORT_HISTORY}` : null,
    ["transactions", "envelopes", "planning"],
  );
  const ledger = resource.data;
  const coverage = useMemo(() => ledger && readCoverage(ledger), [ledger]);
  return { access, ledger, coverage, error: resource.error, retry: resource.retry, retryAccess: () => void features.refreshFeatures() } as const;
}
export type SpendingHistory = ReturnType<typeof useSpendingHistory>;

/** Everything before there's a report to show: checking, not turned on, loading, and not loading. */
export function HistoryView({ history, skeleton, offer, children }: {
  history: SpendingHistory;
  skeleton: ReactNode;
  offer: ReactNode;
  children: (ledger: SpendingLedger, coverage: Coverage) => ReactNode;
}) {
  const { access, ledger, coverage, error, retry, retryAccess } = history;
  if (access === "off")
    return (
      <section className="nl-panel nl-position-empty">
        <ChartNoAxesCombined size={30} aria-hidden="true" />
        {offer}
        <Link className="nl-primary" href="/new/settings/features">Manage features <ArrowRight size={16} aria-hidden="true" /></Link>
      </section>
    );
  if (access === "unknown" || (error && !ledger))
    return (
      <div className="nl-panel" role="alert">
        <h2>{access === "unknown" ? "Your budget settings couldn’t load" : "Your spending history couldn’t load"}</h2>
        <p>Nothing in your budget changed. Check your connection and try again.</p>
        <button className="nl-secondary" onClick={access === "unknown" ? retryAccess : retry}>Try again</button>
      </div>
    );
  if (!ledger || !coverage) return skeleton;
  return (
    <>
      {error && (
        <p className="nl-notice" role="status">
          These numbers couldn’t be refreshed, so they may be a little old. <button className="nl-report-link" onClick={retry}>Try again</button>
        </p>
      )}
      {children(ledger, coverage)}
    </>
  );
}

export const notCounted: Record<Exclude<MonthState, "counted">, string> = {
  before: "Before your history starts",
  partial: "Not counted. Your history starts partway through it",
  empty: "Not counted. Nothing is recorded",
  unfinished: "Not counted yet. It looks unfinished",
};

/** Which months were left out, and what might be missing. `from` is the oldest month the view used. */
export function CoverageNotes({ ledger, coverage, from = 0 }: { ledger: SpendingLedger; coverage: Coverage; from?: number }) {
  const { data } = useBudget();
  const name = (month: number) => monthName(ledger.months[month]);
  function text(note: CoverageNote) {
    if (note.kind === "empty") return `Nothing is recorded in ${name(note.month)}, so it isn’t counted.`;
    if (note.kind === "partial") return `${name(note.month)} isn’t counted, because your history starts partway through it.`;
    if (note.kind === "unfinished") return `${name(note.month)} isn’t counted yet. Its newest transaction is from ${dayName(note.latest)}.`;
    if (note.kind === "thin") return `${name(note.month)} has ${count(note.count, "transaction")}, and you usually have about ${note.usual}. Some may be missing.`;
    const { kind, id } = note.source;
    const source = kind === "card" ? data?.cards.find((c) => c.id === id) : data?.accounts.find((a) => a.id === id);
    return source ? `${source.name} has nothing in ${name(note.month)}. It usually has about ${count(note.usual, "transaction")}.` : null;
  }
  const notes = coverage.notes.filter((note) => note.month >= from).flatMap((note) => text(note) ?? []);
  if (!notes.length) return null;
  return (
    <aside className="nl-notice nl-report-gaps" aria-label="Gaps in your history">
      <strong>{notes.length === 1 ? "One thing to know about this history" : "A few things to know about this history"}</strong>
      <ul>{notes.slice(0, 3).map((note) => <li key={note}>{note}</li>)}</ul>
      {notes.length > 3 && (
        <details>
          <summary>{count(notes.length - 3, "more note")}</summary>
          <ul>{notes.slice(3).map((note) => <li key={note}>{note}</li>)}</ul>
        </details>
      )}
      <Link href="/new/imports">Import what’s missing <ArrowRight size={14} aria-hidden="true" /></Link>
    </aside>
  );
}

/** Said the same way on every view. */
export function CountingRule({ children }: { children?: ReactNode }) {
  return <p className="nl-footnote">Spending is purchases minus refunds. Transfers, card payments and income aren’t counted.{children && <> {children}</>}</p>;
}

/** Too few complete months for a view to say anything. */
export function NotEnough({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="nl-panel nl-position-empty">
      <ChartNoAxesCombined size={30} aria-hidden="true" />
      <h2>{title}</h2>
      <p>{children}</p>
      <div className="nl-report-actions">
        <Link className="nl-primary" href="/new/imports">Import transactions</Link>
        <Link className="nl-secondary" href="/new/imports/history">Bring history from another app</Link>
      </div>
    </section>
  );
}
