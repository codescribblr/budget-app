"use client";
import { freshFetch as fetch } from "@/lib/view-freshness";
import { useResourceVersion } from "./use-resource-version";
import { useCallback, useEffect, useState } from "react";
import { useFeatures } from "@/contexts/FeatureContext";
import type { AllWorthReport, AllWorthSummary } from "@/lib/net-worth-report";
import { useBudget } from "./budget-context";

/** Net worth across this person's budgets. `details` adds each budget's records and history. */
export function useNetWorth(details: true): Loaded<AllWorthReport>;
export function useNetWorth(details?: false): Loaded<AllWorthSummary>;
export function useNetWorth(details = false): Loaded<AllWorthReport | AllWorthSummary> {
  const resourceVersion = useResourceVersion("balances", "envelopes", "transactions", "planning", "settings");
  const features = useFeatures();
  const { data: budget, today } = useBudget();
  const accountId = budget?.identity.activeAccountId;
  const enabled = features.hasPremium && features.isFeatureEnabled("retirement_planning");
  const [result, setResult] = useState<{ accountId: number; data: AllWorthReport | AllWorthSummary } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  // A budget was added, renamed, deleted, or stopped counting.
  useEffect(() => {
    window.addEventListener("accountRenamed", retry);
    return () => window.removeEventListener("accountRenamed", retry);
  }, [retry]);
  useEffect(() => {
    if (!enabled || !accountId) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");

    fetch(`/api/net-worth/all${details ? "?details=true" : ""}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Net worth could not load.");
        if (!Array.isArray(body.budgets) || (details ? !Array.isArray(body.lookalikes) : !body.all?.current))
          throw new Error("Net worth data could not be read.");
        if (!controller.signal.aborted) setResult({ accountId, data: body });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message || "Net worth could not load.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [enabled, accountId, today, attempt, details, resourceVersion]);
  return {
    data: enabled && result && result.accountId === accountId ? result.data : null,
    loading: loading && (!result || result.accountId !== accountId),
    error,
    enabled,
    features,
    retry,
  };
}
interface Loaded<T> {
  data: T | null;
  loading: boolean;
  error: string;
  enabled: boolean;
  features: ReturnType<typeof useFeatures>;
  retry: () => void;
}
