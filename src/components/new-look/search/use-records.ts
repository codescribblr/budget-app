"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ResourceFamily } from "@/lib/resource-refresh";
import type { SubscriptionsData } from "@/lib/recurring-charges/store";
import type { FeatureName } from "@/lib/feature-flags";
import type { TransactionReviewResult } from "@/lib/transaction-review";
import type { GoalWithDetails, Loan, NonCashAsset, Tag } from "@/lib/types";
import { useFeatures } from "@/contexts/FeatureContext";
import { useBudget } from "../budget-context";
import { hasTool } from "../navigation";
import { useResourceVersion } from "../use-resource-version";

async function read<T>(url: string, signal?: AbortSignal): Promise<T> {
  // Not the page's own request: a failed search shouldn't say the page is out of date.
  const response = await fetch(url, { cache: "no-store", signal });
  if (!response.ok) throw new Error("Search couldn’t load this.");
  return response.json() as Promise<T>;
}

/** A list the page hasn't loaded itself. It's asked for once search needs it, and again after something changed. */
function useList<T>(url: string | null, families: ResourceFamily[], pick: (body: unknown) => T[] | undefined, wanted: boolean) {
  const { data: budget } = useBudget();
  const version = useResourceVersion(...families);
  const [attempt, setAttempt] = useState(0);
  const scope = budget && url ? `${budget.userId}:${budget.identity.activeAccountId}:${url}` : null;
  const request = wanted && scope ? `${scope}:${version}:${attempt}` : null;
  const [result, setResult] = useState<{ scope: string; rows: T[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const asked = useRef<string | null>(null);
  const picker = useRef(pick);
  picker.current = pick;
  useEffect(() => {
    if (!request || !scope || !url || asked.current === request) return;
    asked.current = request;
    read<unknown>(url)
      .then((body) => {
        const rows = picker.current(body);
        if (!Array.isArray(rows)) throw new Error("Search couldn’t read this.");
        if (asked.current === request) setResult({ scope, rows });
      })
      .catch(() => { if (asked.current === request) setFailed(request); });
  }, [request, scope, url]);
  const rows = result?.scope === scope ? result.rows : null;
  const hasFailed = !!request && failed === request;
  return { rows, failed: hasFailed, pending: !!request && !rows && !hasFailed, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}

const rowsIn = <T,>(body: unknown) => (Array.isArray(body) ? (body as T[]) : undefined);

/** The records only search needs. Envelopes, accounts and cards are already here with the budget. */
export function useSearchLists(open: boolean, typing: boolean) {
  const tools = useFeatures();
  const { data, today } = useBudget();
  const on = (tool: FeatureName) => hasTool([tool], tools);
  const budgetId = data?.identity.activeAccountId;
  return {
    goals: useList<GoalWithDetails>(on("goals") ? "/api/goals" : null, ["planning", "balances", "envelopes"], rowsIn, open),
    loans: useList<Loan>(on("loans") ? "/api/loans" : null, ["planning", "balances"], rowsIn, open),
    assets: useList<NonCashAsset>(on("non_cash_assets") ? "/api/non-cash-assets" : null, ["planning", "balances"], rowsIn, open),
    tags: useList<Tag>(on("tags") ? "/api/tags" : null, ["transactions", "settings"], rowsIn, open),
    // Finding these can take a moment the first time, so it waits until somebody is searching.
    charges: useList<SubscriptionsData["charges"][number]>(
      on("recurring_transactions") && budgetId ? `/api/new/subscriptions?${new URLSearchParams({ budgetId: String(budgetId), today })}` : null,
      ["transactions", "settings"], (body) => (body as SubscriptionsData | null)?.charges, open && typing),
  };
}
export type SearchLists = ReturnType<typeof useSearchLists>;

/** The server needs a few letters before it's worth looking. */
export const TRANSACTION_LETTERS = 3;
const PAUSE = 250;

/** The same search as the transactions page, so “see all” shows what was promised. */
export function useTransactionSearch(query: string) {
  const { data: budget } = useBudget();
  const version = useResourceVersion("transactions");
  const [attempt, setAttempt] = useState(0);
  const text = query.trim();
  const url = budget && text.length >= TRANSACTION_LETTERS ? `/api/transactions/review?${new URLSearchParams({ q: text, pageSize: "25" })}` : null;
  const [answer, setAnswer] = useState<{ url: string; result: TransactionReviewResult | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      read<TransactionReviewResult>(url, controller.signal)
        .then((result) => {
          if (!Array.isArray(result?.transactions)) throw new Error("Search couldn’t read this.");
          if (!controller.signal.aborted) setAnswer({ url, result });
        })
        .catch(() => { if (!controller.signal.aborted) setAnswer({ url, result: null }); });
    }, PAUSE);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, version, attempt]);
  const here = url && answer?.url === url ? answer : null;
  return {
    result: here?.result ?? null,
    failed: !!here && !here.result,
    pending: !!url && !here,
    retry: useCallback(() => { setAnswer(null); setAttempt((n) => n + 1); }, []),
  };
}
