"use client";
import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { useBudgets } from "@/hooks/use-budgets";
import type { BudgetEntry } from "@/lib/budget-accounts-cache";
import { openBudget } from "@/lib/open-budget";
import { PageHeading } from "../common";
import { SkeletonLine } from "../home-skeleton";
import { CreateBudgetDialog } from "./create-dialog";
import { BudgetSwatch } from "./swatch";

/** A link or an open tab named a budget this person can't open, or they have none left. It never says which one it was. */
export function BudgetUnavailable() {
  const { budgets, loaded, failed, load } = useBudgets();
  const [opening, setOpening] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const none = loaded && !budgets.length;
  async function open(budget: BudgetEntry) {
    if (opening !== null) return;
    setOpening(budget.accountId);
    await openBudget(budget, "/new").catch((error: Error) => toast.error(error.message));
    setOpening(null);
  }
  return (
    <div className="nl-budgets">
      <PageHeading
        eyebrow="Your budgets"
        title={none ? "You don’t have a budget right now" : "You can’t open that budget"}
        description={none ? "The last one was deleted, or you don’t have access to it anymore. Your login still works, so you can start a new one." : "It may have been deleted, or you may not have access to it anymore. Choose one of yours to carry on."}
      />
      {failed && !loaded ? <p className="nl-notice" role="alert">We couldn’t load your budgets. <button type="button" className="nl-secondary" onClick={load}>Try again</button></p>
        : none ? <div><button type="button" className="nl-primary" onClick={() => setCreating(true)}><Plus size={16} aria-hidden="true" /> New budget</button></div> : (
        <ul className="nl-list nl-budget-list">
          {loaded ? budgets.map((budget) => (
            <li key={budget.accountId}>
              <BudgetSwatch name={budget.accountName} color={budget.color} />
              <div><h2>{budget.accountName}</h2></div>
              <button type="button" className="nl-secondary" disabled={opening !== null} aria-busy={opening === budget.accountId} onClick={() => void open(budget)}>{opening === budget.accountId ? "Opening…" : "Open"}</button>
            </li>
          )) : <li role="status" aria-label="Loading your budgets"><SkeletonLine width={32} height={32} /><div><SkeletonLine width={130} height={14} /></div></li>}
        </ul>
      )}
      <p className="nl-setup-help">Deleted it by mistake? You can bring a budget back for 30 days in <Link href="/new/settings/account">Manage budgets</Link>.</p>
      {creating && <CreateBudgetDialog budgets={budgets} limit={null} current={null} onClose={() => setCreating(false)} />}
    </div>
  );
}
