"use client";
import { useCallback, useRef, useState } from "react";
import { HistoryError, sendHistory, type HistoryResult, type HistoryRow } from "@/lib/import/budget-apps/history";

export type HistoryRun = { state: "idle" } | { state: "running"; done: number; total: number } | { state: "failed"; message: string; done: number; total: number } | { state: "done"; result: HistoryResult; total: number };
/** Adds history a piece at a time. It keeps going if someone moves to another page in the app. */
export function useHistoryRun(budgetId: number | undefined) {
  const [run, setRun] = useState<HistoryRun>({ state: "idle" }), importId = useRef<string | null>(null), busy = useRef(false);
  const start = useCallback(async (rows: HistoryRow[], app: string) => {
    if (busy.current || !budgetId || !rows.length) return;
    busy.current = true;
    // One id across retries, so undo takes back every piece.
    importId.current ??= crypto.randomUUID();
    const total = rows.length;
    setRun({ state: "running", done: 0, total });
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    try { setRun({ state: "done", result: await sendHistory(rows, { budgetId, app, importId: importId.current, onProgress: (done) => setRun({ state: "running", done, total }) }), total }); }
    catch (error) { setRun({ state: "failed", message: error instanceof Error ? error.message : "Something went wrong. Try again.", done: error instanceof HistoryError ? error.done : 0, total }); }
    window.removeEventListener("beforeunload", warn);
    busy.current = false;
    window.dispatchEvent(new Event("budget-mutated"));
  }, [budgetId]);
  /** Ready for other files. The next import can be undone by itself. */
  const reset = useCallback(() => { importId.current = null; setRun({ state: "idle" }); }, []);
  return { run, start, reset };
}
export function historySummary({ added, already, matched }: HistoryResult) {
  const count = (value: number) => value.toLocaleString("en-US");
  return [added || (!already && !matched) ? `${count(added)} past ${added === 1 ? "transaction was" : "transactions were"} added.` : "", already ? `${count(already)} ${already === 1 ? "was" : "were"} already here.` : "", matched ? `${count(matched)} matched ${matched === 1 ? "a transaction" : "transactions"} you’d already imported.` : ""].filter(Boolean).join(" ");
}
