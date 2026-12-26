"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { historySummary, useHistoryRun } from "@/components/import/use-history-run";
import { appName, type AppId } from "@/lib/import/budget-apps/apps";
import { historyRows, suggestTargets } from "@/lib/import/budget-apps/history";
import { budgetRequest } from "@/lib/budget-request";
import type { SetupResult } from "@/lib/setup/types";
import { Note } from "./controls";
import type { MoveWork } from "./steps-move";
import styles from "./setup.module.css";

type Named = { id: number; name: string };
/** Brings the old transactions over as soon as their envelopes exist. */
export function FinishHistory({ result, budgetId, work }: { result: SetupResult; budgetId: number; work: MoveWork | null }) {
  const { run, start } = useHistoryRun(budgetId), [problem, setProblem] = useState<string | null>(null), begun = useRef(false), move = result.move;
  const begin = useCallback(async () => {
    if (!move || !work) return;
    setProblem(null);
    try {
      const [categories, accounts, cards] = await Promise.all([budgetRequest<Named[]>("/api/categories"), budgetRequest<Named[]>("/api/accounts"), budgetRequest<Named[]>("/api/credit-cards")]);
      await start(historyRows(work.budget, suggestTargets(work.budget, { categories, accounts, cards }, move)), move.app);
    } catch { setProblem("We couldn’t start bringing over your history. Your budget is safe."); }
  }, [move, work, start]);
  useEffect(() => { if (!begun.current) { begun.current = true; void begin(); } }, [begin]);
  if (!move) return null;
  if (!work) return <Note title="One thing left: your history">Your budget is ready. To bring over your {move.count.toLocaleString("en-US")} past transactions, choose your {appName(move.app as AppId)} file once more. <Link href="/new/imports/history" className={styles.inlineButton}>Choose the file</Link></Note>;
  const failed = problem ?? (run.state === "failed" ? run.message : null);
  if (failed) return <Note tone="warn" title="Your history isn’t all here yet"><span role="alert">{failed}</span><div><button type="button" className={`${styles.secondary} ${styles.small}`} onClick={() => void begin()}>Try again</button></div></Note>;
  if (run.state === "done") return <Note tone="good" title="Your history came with you"><span role="status">{historySummary(run.result)}</span> They’re in your reports, and they haven’t changed what’s in your envelopes.</Note>;
  const done = run.state === "running" ? run.done : 0, total = run.state === "running" ? run.total : move.count;
  return (
    <section className={styles.next} aria-label="Bringing over your history" aria-busy>
      <h2>Bringing over your history</h2>
      <div className={styles.track} role="progressbar" aria-label="Past transactions brought over" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><i style={{ width: `${Math.max(2, done / Math.max(1, total) * 100)}%` }} /></div>
      <p className={styles.fine}>{done.toLocaleString("en-US")} of {total.toLocaleString("en-US")} transactions. You can look around while this finishes. Just keep this tab open.</p>
    </section>
  );
}
