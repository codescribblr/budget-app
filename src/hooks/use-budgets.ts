"use client";
import { useCallback, useEffect, useState } from "react";
import { useResourceVersion } from "@/components/new-look/use-resource-version";
import { fetchBudgetAccounts, type BudgetAccountsData, type BudgetEntry } from "@/lib/budget-accounts-cache";

/** Every budget this person can open. What was loaded stays on screen while it's checked again. */
export function useBudgets() {
  const version = useResourceVersion("settings");
  const [data, setData] = useState<BudgetAccountsData | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    fetchBudgetAccounts().then((next) => { setData(next); setFailed(false); }, () => setFailed(true));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener("accountRenamed", load);
    return () => window.removeEventListener("accountRenamed", load);
  }, [load, version]);
  const budgets: BudgetEntry[] = data?.accounts ?? [];
  return {
    budgets, failed, load,
    person: data?.userId,
    loaded: !!data,
    current: budgets.find(({ accountId }) => accountId === data?.activeAccountId) ?? null,
    defaultId: data?.defaultAccountId ?? null,
    isAdmin: data?.isAdmin ?? false,
  };
}
