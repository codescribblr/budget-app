"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import MatchColumns from "@/components/import/MatchColumns";
import RowIssues from "@/components/import/RowIssues";
import { historySummary, useHistoryRun } from "@/components/import/use-history-run";
import { appName, budgetApps, budgetFileTypes, findApp, type AppId } from "@/lib/import/budget-apps/apps";
import { historyRows, suggestTargets, takeOldFiles, undoHistory, type HistoryTargets } from "@/lib/import/budget-apps/history";
import type { ColumnChoice, ColumnQuestion } from "@/lib/import/budget-apps/columns";
import { readOldBudget } from "@/lib/import/budget-apps/read";
import type { OldFiles } from "@/lib/import/budget-apps/tables";
import type { RowFixes } from "@/lib/import/issues";
import { DataBoundary, useBudget } from "./budget-context";
import { PageHeading } from "./common";
import { SkeletonRows } from "./skeleton-sections";
import type { SetupProgress } from "./first-month";
import { useBudgetResource } from "./use-budget-resource";

const count = (value: number, one: string, more = `${one}s`) => `${value.toLocaleString("en-US")} ${value === 1 ? one : more}`;
const day = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
interface Earlier { import_id: string; app: string; imported_at: string; transactions: number; first_date: string; last_date: string }

export function HistoryImport() {
  return (
    <>
      <PageHeading eyebrow="Import & review" title="Bring over your history" description="Add past transactions from another budgeting app, with their categories. They show up in your reports and never change what’s in an envelope.">
        <Link className="nl-secondary" href="/new/imports">Back to imports</Link>
      </PageHeading>
      <DataBoundary><History /></DataBoundary>
    </>
  );
}

function History() {
  const { data, canEdit } = useBudget(), budgetId = data?.identity.activeAccountId;
  const { data: setup, error: setupError } = useBudgetResource<SetupProgress>(`/api/setup/progress?budgetId=${budgetId}`, []);
  const { data: past, error: pastError, retry } = useBudgetResource<{ imports: Earlier[] }>("/api/import/history", ["transactions"]);
  const [app, setApp] = useState<AppId>("ynab"), [opened, setOpened] = useState<OldFiles | null>(null), [fixes, setFixes] = useState<RowFixes>({});
  const [reading, setReading] = useState(false), [error, setError] = useState<string | null>(null), [over, setOver] = useState(false);
  const [asking, setAsking] = useState<{ question: ColumnQuestion; files: File[] } | null>(null);
  const [picked, setPicked] = useState<{ categories: Record<string, string>; accounts: Record<string, string> }>({ categories: {}, accounts: {} });
  const { run, start, reset } = useHistoryRun(budgetId), chosen = findApp(app)!;
  const [undone, setUndone] = useState<string | null>(null);
  const budget = useMemo(() => opened && readOldBudget(opened, fixes), [opened, fixes]);
  const envelopes = useMemo(() => data?.categories.filter((row) => !row.is_system && !row.is_buffer).sort((a, b) => a.name.localeCompare(b.name)) ?? [], [data?.categories]);
  const ready = !!setup || !!setupError;
  const suggested = useMemo(() => budget && data && ready ? suggestTargets(budget, { categories: envelopes, accounts: data.accounts, cards: data.cards }, setup?.result?.move) : null, [budget, data, envelopes, setup, ready]);

  const read = useCallback(async (files: File[], choice?: ColumnChoice) => {
    if (!files.length) return;
    setReading(true); setError(null); setUndone(null);
    try {
      const { openOldBudget } = await import("@/lib/import/budget-apps/tables"), found = await openOldBudget(files, choice);
      if (!found && !choice) {
        const question = await (await import("@/lib/import/budget-apps/columns")).askColumns(files);
        if (question) { setAsking({ question, files }); setReading(false); return; }
      }
      if (!found || !found.records.length) throw new Error("We couldn’t find any transactions with categories in that file. For a bank or card file, use the regular import instead.");
      setOpened(found); setFixes({}); setPicked({ categories: {}, accounts: {} }); setApp(found.app); setAsking(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "We couldn’t read that file."); }
    setReading(false);
  }, []);
  const handed = useRef(false);
  useEffect(() => { if (handed.current) return; handed.current = true; const files = takeOldFiles(); if (files) void read(files); }, [read]);

  const categoryOf = (key: string) => picked.categories[key] ?? String(suggested?.categories.get(key) ?? "");
  const accountOf = (name: string) => { const saved = suggested?.accounts.get(name); return picked.accounts[name] ?? (saved ? `${saved.card ? "card" : "account"}-${saved.id}` : ""); };
  const spend = budget ? [...budget.categories.values()].filter((item) => item.role === "spend") : [], uses = useMemo(() => { const map = new Map<string, number>(); for (const row of budget?.transactions ?? []) for (const part of row.parts) map.set(part.category, (map.get(part.category) ?? 0) + 1); return map; }, [budget]);
  const used = spend.filter((item) => uses.get(item.key)).sort((a, b) => Number(!!categoryOf(a.key)) - Number(!!categoryOf(b.key)) || uses.get(b.key)! - uses.get(a.key)!);
  const loose = used.filter((item) => !categoryOf(item.key)).length;
  const targets = (): HistoryTargets => ({
    categories: new Map(spend.flatMap((item) => categoryOf(item.key) ? [[item.key, Number(categoryOf(item.key))] as const] : [])),
    accounts: new Map((budget?.accounts ?? []).flatMap((item) => { const [kind, id] = accountOf(item.name).split("-"); return id ? [[item.name, { id: Number(id), card: kind === "card" }] as const] : []; })),
  });
  const running = run.state === "running", unread = budget?.issues.filter((issue) => issue.kind === "fix" && !fixes[issue.id]?.include).length ?? 0;

  return (
    <div className="nl-history">
      {undone && <p className="nl-notice" role="status">{undone}</p>}
      {!canEdit && <p className="nl-notice">You can view this budget but not add to it. Ask its owner for edit access.</p>}
      {run.state === "done" ? (
        <section className="nl-panel" role="status">
          <h2>Your history is here</h2>
          <p>{historySummary(run.result)}{run.result.archived.length > 0 && ` ${count(run.result.archived.length, "old category", "old categories")} without an envelope ${run.result.archived.length === 1 ? "was" : "were"} kept in the archive.`}</p>
          <div className="nl-history-actions"><Link className="nl-primary" href="/new/reports">See your reports</Link><Link className="nl-secondary" href="/new/transactions">View transactions</Link><button type="button" className="nl-secondary" onClick={() => { reset(); setOpened(null); }}>Bring over another file</button></div>
        </section>
      ) : !budget ? (
        <section className="nl-panel">
          <h2>Choose your files</h2>
          <div className="nl-form"><label>Where is your history now?<select value={app} onChange={(event) => setApp(event.target.value as AppId)}>{budgetApps.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
          <ol className="nl-history-steps">{chosen.steps.map((step) => <li key={step}>{step}</li>)}</ol>
          <div className="nl-history-drop" data-over={over || undefined} data-off={!canEdit || undefined} onDragOver={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>
            <strong>{reading ? "Reading your file…" : "Choose files"}</strong><small>ZIP, CSV, Excel or QIF. You can choose several at once.</small>
            <input type="file" multiple accept={budgetFileTypes} disabled={!canEdit || reading} aria-busy={reading} aria-label="Choose files from your other app" onChange={(event) => { void read([...(event.target.files ?? [])]); event.target.value = ""; }} />
          </div>
          {asking && <MatchColumns key={asking.files.map((file) => `${file.name}${file.size}`).join()} question={asking.question} busy={reading} className="nl-form nl-history-columns" buttonClass="nl-primary" onUse={(choice) => void read(asking.files, choice)} />}
          {error && <p className="nl-error" role="alert">{error}</p>}
        </section>
      ) : (
        <>
          <section className="nl-panel">
            <div className="nl-section-title"><h2>{budget.app === "other" ? "What we read" : `What we read from ${appName(budget.app)}`}</h2><button type="button" className="nl-activity-link" disabled={running} onClick={() => { setOpened(null); setError(null); }}>Use different files</button></div>
            <p>{count(budget.transactions.length, "transaction")} from {day(budget.from!)} to {day(budget.to!)}, in {count(used.length, "category", "categories")}.</p>
            {budget.warnings.map((warning) => <p key={warning} className="nl-notice">{warning}</p>)}
            {budget.issues.length > 0 && <details className="nl-history-issues" open={unread > 0 || undefined}><summary>{unread ? `${count(unread, "row")} we couldn’t read` : `${count(budget.issues.length, "row")} to know about`}</summary><RowIssues issues={budget.issues} fixes={fixes} onChange={setFixes} disabled={running} /></details>}
          </section>
          {!suggested ? <section className="nl-panel"><h2>Match your envelopes</h2><SkeletonRows count={4} label="Matching your envelopes" /></section> : (
            <>
              {budget.accounts.length > 0 && (
                <section className="nl-panel">
                  <h2>Match your accounts</h2><p>Balances don’t change. This only labels each past transaction.</p>
                  <ul className="nl-history-match">{budget.accounts.map((item) => (
                    <li key={item.name}><span><strong>{item.name}</strong><small>{count(item.count, "transaction")}{item.closed ? " · not used lately" : ""}</small></span>
                      <select aria-label={`Account for ${item.name}`} value={accountOf(item.name)} disabled={running} onChange={(event) => setPicked({ ...picked, accounts: { ...picked.accounts, [item.name]: event.target.value } })}>
                        <option value="">No account</option>{data!.accounts.map((row) => <option key={row.id} value={`account-${row.id}`}>{row.name}</option>)}{data!.cards.map((row) => <option key={row.id} value={`card-${row.id}`}>{row.name}</option>)}
                      </select></li>))}</ul>
                </section>
              )}
              <section className="nl-panel">
                <h2>Match your envelopes</h2>
                <p>{loose ? `${count(loose, "old category doesn’t", "old categories don’t")} match an envelope yet. Pick one, or keep it as its own archived envelope so nothing is lost.` : "Every old category has a home."}</p>
                <ul className="nl-history-match">{used.map((item) => (
                  <li key={item.key} data-loose={!categoryOf(item.key) || undefined}><span><strong>{item.name}</strong><small>{item.group ? `${item.group} · ` : ""}{count(uses.get(item.key)!, "transaction")}</small></span>
                    <select aria-label={`Envelope for ${item.name}`} value={categoryOf(item.key)} disabled={running} onChange={(event) => setPicked({ ...picked, categories: { ...picked.categories, [item.key]: event.target.value } })}>
                      <option value="">Keep in the archive</option>{envelopes.map((row) => <option key={row.id} value={row.id}>{row.name}{row.is_archived ? " (archived)" : ""}</option>)}
                    </select></li>))}</ul>
              </section>
            </>
          )}
          <section className="nl-panel nl-history-go">
            {run.state === "running" && <><div className="nl-history-track" role="progressbar" aria-label="Transactions brought over" aria-valuemin={0} aria-valuemax={run.total} aria-valuenow={run.done}><i style={{ width: `${Math.max(2, run.done / run.total * 100)}%` }} /></div><p>{run.done.toLocaleString("en-US")} of {run.total.toLocaleString("en-US")}. Keep this tab open until it finishes.</p></>}
            {run.state === "failed" && <p className="nl-error" role="alert">{run.message}</p>}
            <button type="button" className="nl-primary" disabled={!canEdit || !suggested || running || !budget.transactions.length} aria-busy={running} onClick={() => void start(historyRows(budget, targets()), budget.app)}>{running ? "Bringing it over…" : run.state === "failed" ? "Try again" : `Bring over ${count(budget.transactions.length, "transaction")}`}</button>
            {!running && <p>Anything already here is skipped, so this is safe to do twice.</p>}
          </section>
        </>
      )}
      {past ? past.imports.length > 0 && <EarlierImports imports={past.imports} budgetId={budgetId!} canEdit={canEdit && !running} onUndone={(message) => { setUndone(message); reset(); setOpened(null); retry(); }} />
        : pastError ? <section className="nl-panel"><h2>Earlier imports</h2><p className="nl-error" role="alert">These couldn’t be loaded.</p><button type="button" className="nl-secondary" onClick={retry}>Try again</button></section>
        : <section className="nl-panel"><h2>Earlier imports</h2><SkeletonRows count={1} label="Loading earlier imports" /></section>}
    </div>
  );
}

function EarlierImports({ imports, budgetId, canEdit, onUndone }: { imports: Earlier[]; budgetId: number; canEdit: boolean; onUndone: (message: string) => void }) {
  const [asking, setAsking] = useState<string | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  async function undo(id: string) {
    setBusy(true); setProblem(null);
    try { const { removed, kept } = await undoHistory(budgetId, id); setAsking(null); window.dispatchEvent(new Event("budget-mutated")); onUndone(`${count(removed, "past transaction")} removed.${kept ? ` ${count(kept, "transaction")} you’ve since made part of your budget stayed.` : ""} Your envelopes and balances are the same.`); }
    catch (error) { setProblem(error instanceof Error ? error.message : "We couldn’t undo that. Try again."); }
    setBusy(false);
  }
  return (
    <section className="nl-panel">
      <h2>Earlier imports</h2>
      {problem && <p className="nl-error" role="alert">{problem}</p>}
      <ul className="nl-history-match">{imports.map((item) => (
        <li key={item.import_id}><span><strong>{item.app === "other" ? "Another app" : findApp(item.app)?.name ?? item.app}</strong><small>{count(item.transactions, "transaction")}, {day(item.first_date)} to {day(item.last_date)} · added {day(item.imported_at)}</small></span>
          {asking === item.import_id ? <span className="nl-history-actions"><button type="button" className="nl-primary" disabled={busy} aria-busy={busy} onClick={() => void undo(item.import_id)}>{busy ? "Removing…" : `Remove ${item.transactions.toLocaleString("en-US")}`}</button><button type="button" className="nl-secondary" disabled={busy} onClick={() => setAsking(null)}>Keep them</button></span>
            : <button type="button" className="nl-secondary" disabled={!canEdit} onClick={() => { setAsking(item.import_id); setProblem(null); }}>Undo</button>}</li>))}</ul>
    </section>
  );
}
