"use client";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import type { SubscriptionsChange } from "@/app/api/new/subscriptions/route";
import { useFeatures } from "@/contexts/FeatureContext";
import type { System } from "@/lib/recurring-charges/old-system";
import type { SubscriptionsData } from "@/lib/recurring-charges/store";
import type { AlertSettings, AlertType, Choice } from "@/lib/recurring-charges/types";
import { budgetRequest, useBudget } from "../budget-context";
import { PageSkeleton } from "../page-skeleton";
import { useBudgetResource } from "../use-budget-resource";

const address = "/api/new/subscriptions";

/** Everything the pages show, from one request. A save sends one change and gets it all back. */
function useLoaded() {
  const { today, data: budget } = useBudget();
  const budgetId = budget!.identity.activeAccountId;
  const { data: loaded, error, loading, retry } = useBudgetResource<SubscriptionsData>(`${address}?${new URLSearchParams({ budgetId: String(budgetId), today })}`, ["transactions", "settings"]);
  // What a save gave back stands in until the next load.
  const [saved, setSaved] = useState<{ over: SubscriptionsData; data: SubscriptionsData } | null>(null);
  const now = useRef({ loaded, loading });
  now.current = { loaded, loading };
  const data = saved && saved.over === loaded ? saved.data : loaded;

  async function save(change: SubscriptionsChange) {
    const data = await budgetRequest<SubscriptionsData>(address, { budgetId, today, change });
    setSaved({ over: now.current.loaded!, data });
    // One that started before the save would bring back what it was.
    if (now.current.loading) retry();
  }
  const own = useMemo(() => new Map(Object.entries(data?.own ?? {})), [data]);
  return {
    error,
    retry,
    value: data && {
      ...data,
      own,
      today,
      choose: (key: string, choice: Choice | null) => save({ charge: Number(key), choice }),
      saveSettings: (settings: Partial<AlertSettings>) => save({ settings }),
      /** The same as the usual setting means it follows that again. No type clears every one. */
      saveOwn: (key: string, alert?: AlertType, on: boolean | null = null) => save({ charge: Number(key), alert, on }),
      switchSystem: (system: System) => save({ system }),
    },
  };
}

const SubscriptionsContext = createContext<NonNullable<ReturnType<typeof useLoaded>["value"]> | null>(null);
export function useSubscriptions() {
  const context = useContext(SubscriptionsContext);
  if (!context) throw new Error("SubscriptionsProvider is required");
  return context;
}

export function SubscriptionsProvider({ children }: { children: ReactNode }) {
  const { loading, error, hasPremium, isFeatureEnabled, refreshFeatures } = useFeatures();
  const { data: budget } = useBudget();
  const opening = useBudgetInLink();
  if (opening === "failed") return <CantLoad retry={() => window.location.reload()} />;
  if (opening || !budget) return <PageSkeleton />;
  if (hasPremium && isFeatureEnabled("recurring_transactions")) return <Loaded>{children}</Loaded>;
  if (error) return <CantLoad retry={() => void refreshFeatures()} />;
  if (loading) return <PageSkeleton />;
  return (
    <section className="nl-panel">
      <h2>Subscriptions & bills is off for this budget</h2>
      <p>Turn on {hasPremium ? "it" : "Premium"} and we’ll find them in your transactions, then tell you when one is coming up or costs more.</p>
      <Link className="nl-primary" href={hasPremium ? "/new/settings/features" : "/new/settings/subscription"}>{hasPremium ? "Turn it on" : "See Premium"}</Link>
    </section>
  );
}

function Loaded({ children }: { children: ReactNode }) {
  const { value, error, retry } = useLoaded();
  if (value)
    return (
      <SubscriptionsContext.Provider value={value}>
        {error && (
          <p className="nl-notice" role="alert">
            We couldn’t check for anything new, so this is what we had. <button type="button" className="nl-secondary" onClick={retry}>Try again</button>
          </p>
        )}
        {children}
      </SubscriptionsContext.Provider>
    );
  return error ? <CantLoad retry={retry} /> : <PageSkeleton />;
}

const CantLoad = ({ retry }: { retry: () => void }) => (
  <section className="nl-panel" role="alert">
    <h2>We couldn’t load your subscriptions</h2>
    <p>Nothing is lost. Check your connection and try again.</p>
    <button type="button" className="nl-primary" onClick={retry}>Try again</button>
  </section>
);

/** A link in an email names its budget. Opens that one first if they were last in another. */
function useBudgetInLink(): boolean | "failed" {
  const wanted = Number(useSearchParams().get("budget"));
  const pathname = usePathname();
  const { data: budget } = useBudget();
  const [failed, setFailed] = useState(false);
  const opening = !!budget && wanted !== budget.identity.activeAccountId && budget.identity.accounts.some(({ accountId }) => accountId === wanted);
  useEffect(() => {
    if (!opening) return;
    budgetRequest("/api/budget-accounts/switch", { accountId: wanted }).then(() => window.location.replace(pathname), () => setFailed(true));
  }, [opening, wanted, pathname]);
  return opening && failed ? "failed" : opening;
}

/** One save at a time per control. A second tap does nothing until the first settles. */
export function useSaving() {
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  async function run(save: () => Promise<void>, done?: () => void) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      await save();
      done?.();
    } catch {
      toast.error("That didn’t save. Please try again.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return [saving, run] as const;
}
