"use client";
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useBudgets } from "@/hooks/use-budgets";
import { openBudget } from "@/lib/open-budget";
import { PageHeading } from "../common";
import { SkeletonLine } from "../home-skeleton";
import { BudgetSwatch } from "./swatch";

/** A link or an open tab named a budget this person can't open. It never says which one. */
export function BudgetUnavailable() {
  const { budgets, loaded, failed, load } = useBudgets();
  const [opening, setOpening] = useState<number | null>(null);
  async function open(id: number) {
    if (opening !== null) return;
    setOpening(id);
    await openBudget(id, "/new").catch((error: Error) => toast.error(error.message));
    setOpening(null);
  }
  return (
    <div className="nl-budgets">
      <PageHeading eyebrow="Your budgets" title="You can’t open that budget" description="It may have been deleted, or you may not have access to it anymore. Choose one of yours to carry on." />
      {failed && !loaded ? <p className="nl-notice" role="alert">We couldn’t load your budgets. <button type="button" className="nl-secondary" onClick={load}>Try again</button></p> : (
        <ul className="nl-list nl-budget-list">
          {loaded ? budgets.map(({ accountId, accountName, color }) => (
            <li key={accountId}>
              <BudgetSwatch name={accountName} color={color} />
              <div><h2>{accountName}</h2></div>
              <button type="button" className="nl-secondary" disabled={opening !== null} aria-busy={opening === accountId} onClick={() => void open(accountId)}>{opening === accountId ? "Opening…" : "Open"}</button>
            </li>
          )) : <li role="status" aria-label="Loading your budgets"><SkeletonLine width={32} height={32} /><div><SkeletonLine width={130} height={14} /></div></li>}
        </ul>
      )}
      <p className="nl-setup-help">Deleted it by mistake? You can bring a budget back for 30 days in <Link href="/new/settings/account">Manage budgets</Link>.</p>
    </div>
  );
}
