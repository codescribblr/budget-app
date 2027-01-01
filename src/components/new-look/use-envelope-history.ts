"use client";

import { useCallback, useEffect, useState } from "react";
import { planningMonths, type PlanningHistory } from "@/lib/envelope-planning-history";
import { freshFetch } from "@/lib/view-freshness";
import { useBudget } from "./budget-context";
import { useResourceVersion } from "./use-resource-version";

interface HistoryState {
  scope: string;
  data: PlanningHistory | null;
  error: string | null;
  pending: boolean;
}

const empty: HistoryState = { scope: "", data: null, error: null, pending: false };

export function useEnvelopeHistory() {
  const { data: budget, today } = useBudget();
  const budgetId = budget?.identity.activeAccountId;
  const userId = budget?.userId;
  const month = today.slice(0, 7);
  const scope = budgetId && userId ? `${userId}:${budgetId}:${month}` : "";
  const version = useResourceVersion("envelopes", "transactions");
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const [state, setState] = useState(empty);

  useEffect(() => {
    if (!scope) {
      setState(empty);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setState((old) => ({
      scope, data: old.scope === scope ? old.data : null, error: null, pending: true,
    }));

    async function load() {
      let clear = false;
      try {
        const response = await freshFetch(
          `/api/new/envelope-history?budgetId=${budgetId}&month=${month}`,
          { signal, cache: "no-store" },
        );
        if (!response.ok) {
          clear = [401, 403, 409].includes(response.status);
          throw new Error();
        }
        const data: PlanningHistory = await response.json();
        if (data?.userId !== userId || data?.budgetId !== budgetId) {
          clear = true;
          throw new Error();
        }
        if (!Array.isArray(data.months) || data.months.join() !== planningMonths(month).join() ||
            !data.envelopes || Object.values(data.envelopes).some((e) =>
              !Array.isArray(e.history) || e.history.length !== 13))
          throw new Error();
        if (!signal.aborted) setState({ scope, data, error: null, pending: false });
      } catch {
        if (signal.aborted) return;
        setState((old) => ({
          scope,
          data: clear || old.scope !== scope ? null : old.data,
          error: clear
            ? "Your budget or login changed. Reload to continue."
            : "Couldn’t refresh spending history. Please try again.",
          pending: false,
        }));
      }
    }
    void load();
    return () => controller.abort();
  }, [scope, userId, budgetId, month, version, attempt]);

  // Do not show records from another login, budget or month, even on the
  // render before a new effect starts.
  const current = state.scope === scope ? state : empty;
  return {
    data: current.data,
    loading: !current.data && !current.error,
    refreshing: !!current.data && current.pending,
    error: current.error,
    retry,
  };
}
