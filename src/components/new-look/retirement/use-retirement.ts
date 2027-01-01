"use client";
import { useCallback, useEffect, useState } from "react";
import { useFeatures } from "@/contexts/FeatureContext";
import type { RetirementPage } from "@/lib/retirement/page";
import { freshFetch } from "@/lib/view-freshness";
import { useBudget } from "../budget-context";
import { useResourceVersion } from "../use-resource-version";

/** The budgets that count and the saved plan. A refresh keeps what's on screen until the new answer is in. */
export function useRetirement() {
  const version = useResourceVersion("balances", "envelopes", "transactions", "planning", "settings");
  const features = useFeatures();
  const { data: budget, today } = useBudget();
  const scope = budget ? `${budget.userId}:${budget.identity.activeAccountId}` : null;
  const enabled = features.hasPremium && features.isFeatureEnabled("retirement_planning");
  const [result, setResult] = useState<{ scope: string; page: RetirementPage } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  // A budget was added, renamed, deleted, or stopped counting.
  useEffect(() => {
    window.addEventListener("accountRenamed", retry);
    return () => window.removeEventListener("accountRenamed", retry);
  }, [retry]);
  useEffect(() => {
    if (!enabled || !scope) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    freshFetch(`/api/new/retirement?today=${today}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(body?.budgets)) throw new Error(body?.error || "Your retirement plan couldn’t load. Please try again.");
        if (!controller.signal.aborted) setResult({ scope, page: body });
      })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure instanceof TypeError ? "We couldn’t reach Jarback. Check your connection and try again." : failure.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [enabled, scope, today, version, attempt]);
  /** What a save answered, so the page doesn't wait for the next load to show it. */
  const keep = useCallback((change: Partial<RetirementPage>) => setResult((before) => before && { ...before, page: { ...before.page, ...change } }), []);
  return { page: enabled && result?.scope === scope ? result.page : null, error, loading, enabled, features, retry, keep };
}
