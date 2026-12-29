"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { budgetRequest } from "@/lib/budget-request";
import type { WorthGroup } from "@/lib/net-worth-report";
import { sameName, type KnownRecord, type Lookalike, type OtherRecords } from "@/lib/same-account";

/** Accounts in two budgets that may be one real account, so it's counted twice. */
export function Lookalikes({ found }: { found: Lookalike[] }) {
  const [settled, setSettled] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const shown = found.filter(({ key }) => !settled.includes(key));
  if (!shown.length) return null;
  async function different(key: string) {
    if (busy) return;
    setBusy(key);
    try {
      await budgetRequest("/api/net-worth/different", { key });
      setSettled((before) => [...before, key]);
    } catch (error) { toast.error((error as Error).message); }
    finally { setBusy(null); }
  }
  return (
    <section className="nl-panel nl-lookalikes" aria-labelledby="lookalikes-title">
      <h2 id="lookalikes-title">{shown.length === 1 ? "One account may be counted twice" : "Some accounts may be counted twice"}</h2>
      <p>These look like the same account in two budgets. If one is, delete it from the budget it doesn’t belong in.</p>
      <ul>
        {shown.map(({ key, first, second }) => (
          <li key={key}>
            <p><strong>{first.name}</strong> in {first.budget.name}, and <strong>{second.name}</strong> in {second.budget.name}</p>
            <button type="button" className="nl-secondary" disabled={!!busy} aria-busy={busy === key} onClick={() => void different(key)}>{busy === key ? "Saving…" : "These are different"}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** For a form that adds something. It says when another budget has one by that name, and never stops anyone. */
export function AlreadyInAnotherBudget({ kind, name }: { kind: WorthGroup; name: string }) {
  const [others, setOthers] = useState<KnownRecord[]>([]);
  useEffect(() => {
    let active = true;
    // It's only a hint. If this can't load, the form works without it.
    budgetRequest<OtherRecords>("/api/budget-accounts/other-records").then(({ records }) => { if (active) setOthers(records); }, () => {});
    return () => { active = false; };
  }, []);
  const same = others.find((other) => other.kind === kind && sameName(other.name, name));
  return (
    <div role="status">
      {same && <p className="nl-notice">{same.budget.name} already has “{same.name}”. If it’s the same one, keep it in one budget only, or your net worth can count it twice.</p>}
    </div>
  );
}
