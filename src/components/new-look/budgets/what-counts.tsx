"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { useFeatures } from "@/contexts/FeatureContext";
import { budgetsChanged, type BudgetEntry } from "@/lib/budget-accounts-cache";
import { budgetRequest } from "@/lib/budget-request";
import { SkeletonLine } from "../home-skeleton";
import { BudgetSwatch } from "./swatch";

type Where = "netWorth" | "retirement";
/** By budget id. */
export type Counting = Record<string, Record<Where, boolean>>;
const switches: { where: Where; label: string }[] = [{ where: "netWorth", label: "Net worth" }, { where: "retirement", label: "Retirement forecast" }];

/** Which budgets this person adds up. It's only for them, so somebody they share a budget with chooses for themselves. */
export function WhatCounts({ budgets, counting }: { budgets: BudgetEntry[]; counting: Counting | null }) {
  const { isFeatureEnabled, hasPremium } = useFeatures();
  const [saving, setSaving] = useState<{ id: number; where: Where; counts: boolean } | null>(null);
  /** What was saved here, until the page loads it again. */
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const section = useRef<HTMLElement>(null);
  // The list loads after the page does, so the browser had nothing to scroll to.
  useEffect(() => { if (window.location.hash === "#what-counts") section.current?.scrollIntoView(); }, []);

  async function choose(budget: BudgetEntry, where: Where, counts: boolean) {
    if (saving) return;
    setSaving({ id: budget.accountId, where, counts });
    try {
      await budgetRequest("/api/budget-accounts/counting", { accountId: budget.accountId, where, counts }, "PUT");
      setSaved((before) => ({ ...before, [`${budget.accountId}-${where}`]: counts }));
      budgetsChanged();
    } catch (error) { toast.error((error as Error).message); }
    finally { setSaving(null); }
  }
  return (
    <section ref={section} id="what-counts" className="nl-what-counts" aria-labelledby="what-counts-title">
      <div className="nl-section-title"><h2 id="what-counts-title">What counts</h2></div>
      <p className="nl-setup-help">Choose which budgets to add up. This is only for you, and it doesn’t change the budgets.{!(hasPremium && isFeatureEnabled("retirement_planning")) && " You’ll see the totals in budgets that use the Retirement Planning tool."}</p>
      <ul className="nl-list nl-budget-list">
        {budgets.map((budget) => (
          <li key={budget.accountId}>
            <BudgetSwatch name={budget.accountName} color={budget.color} />
            <div><h3>{budget.accountName}</h3>{!budget.isOwner && <p>Shared with you</p>}</div>
            <div className="nl-what-counts-switches">
              {switches.map(({ where, label }) => {
                const mine = saving?.id === budget.accountId && saving.where === where ? saving : null;
                const now = saved[`${budget.accountId}-${where}`] ?? counting?.[budget.accountId]?.[where];
                return (
                  <label key={where}>
                    {now === undefined ? <SkeletonLine width={42} height={24} /> : (
                      <Switch className="nl-switch" aria-label={`Count ${budget.accountName} in my ${label.toLowerCase()}`} checked={mine?.counts ?? now} aria-busy={!!mine} disabled={!!saving} onCheckedChange={(counts) => void choose(budget, where, counts)} />
                    )}
                    {label}
                  </label>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
