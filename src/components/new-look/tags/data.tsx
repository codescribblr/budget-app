"use client";
import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useFeatures } from "@/contexts/FeatureContext";
import { formatLocalDate, parseLocalDate } from "@/lib/date-utils";
import type { RecentTransaction, TagChange, TagsData } from "@/lib/db/tag-pages";
import { dateBefore } from "@/lib/tag-costs";
import type { RuleSubject } from "@/lib/tag-rules";
import { reviewDatePreset } from "@/lib/transaction-review";
import { DateRangeFilter } from "@/components/ui/date-range-filter";
import { budgetRequest, useBudget } from "../budget-context";
import { PageSkeleton } from "../page-skeleton";
import { useBudgetResource } from "../use-budget-resource";

const address = "/api/new/tags";

/** Everything the pages show, from one request. A save sends one change and gets it all back. */
function useLoaded() {
  const { today, data: budget } = useBudget();
  const budgetId = budget!.identity.activeAccountId;
  const { data: loaded, error, loading, retry } = useBudgetResource<TagsData>(`${address}?budgetId=${budgetId}`, ["transactions"]);
  // What a save gave back stands in until the next load.
  const [saved, setSaved] = useState<{ over: TagsData; data: TagsData } | null>(null);
  const now = useRef({ loaded, loading });
  now.current = { loaded, loading };
  const data = saved && saved.over === loaded ? saved.data : loaded;
  const names = useMemo(() => new Map(data?.envelopes.map(({ id, name }) => [id, name])), [data]);

  /** Gives back the id of whatever it made. */
  async function save(change: TagChange) {
    const { made, ...data } = await budgetRequest<TagsData & { made: number | null }>(address, { budgetId, change });
    setSaved({ over: now.current.loaded!, data });
    // One that started before the save would bring back what it was.
    if (now.current.loading) retry();
    return made;
  }
  return {
    error,
    retry,
    value: data && { ...data, budgetId, today, save, envelopeName: (id: number | null) => (id === null ? "No envelope" : names.get(id) ?? "Deleted envelope") },
  };
}

const TagsContext = createContext<NonNullable<ReturnType<typeof useLoaded>["value"]> | null>(null);
export function useTags() {
  const context = useContext(TagsContext);
  if (!context) throw new Error("TagsProvider is required");
  return context;
}

export function TagsProvider({ children }: { children: ReactNode }) {
  const { loading, error, isFeatureEnabled, refreshFeatures } = useFeatures();
  const { data: budget } = useBudget();
  if (!budget) return <PageSkeleton />;
  if (isFeatureEnabled("tags")) return <Loaded>{children}</Loaded>;
  if (error) return <CantLoad retry={() => void refreshFeatures()} />;
  if (loading) return <PageSkeleton />;
  return (
    <section className="nl-panel">
      <h2>Tags are off for this budget</h2>
      <p>Turn them on to see what a trip, project or event really cost, no matter which envelopes paid for it. Any tags you had are still here.</p>
      <Link className="nl-primary" href="/new/settings/features">Turn them on</Link>
    </section>
  );
}

function Loaded({ children }: { children: ReactNode }) {
  const { value, error, retry } = useLoaded();
  if (value)
    return (
      <TagsContext.Provider value={value}>
        {error && (
          <p className="nl-notice" role="alert">
            We couldn’t check for anything new, so this is what we had. <button type="button" className="nl-secondary" onClick={retry}>Try again</button>
          </p>
        )}
        {children}
      </TagsContext.Provider>
    );
  return error ? <CantLoad retry={retry} /> : <PageSkeleton />;
}

const CantLoad = ({ retry }: { retry: () => void }) => (
  <section className="nl-panel" role="alert">
    <h2>We couldn’t load your tags</h2>
    <p>Nothing is lost. Check your connection and try again.</p>
    <button type="button" className="nl-primary" onClick={retry}>Try again</button>
  </section>
);

/** Every transaction on these days, tagged or not. Nothing loads without both ends. */
export function useDays(from: string | null, to: string | null) {
  const { budgetId } = useTags();
  return useBudgetResource<RecentTransaction[]>(from && to ? `${address}/transactions?${new URLSearchParams({ budgetId: String(budgetId), from, to })}` : null, ["transactions"]);
}

/** The past year, which is what a rule is tried on. */
export function usePastYear() {
  const { today, envelopes, envelopeName } = useTags();
  const { data, error, retry } = useDays(dateBefore(today, 365), today);
  const subjects = useMemo(
    () => data?.map((transaction): { transaction: RecentTransaction; subject: RuleSubject } => ({
      transaction,
      subject: { ...transaction, envelopes: transaction.splits.map(({ category_id }) => ({ id: category_id, name: envelopeName(category_id) })) },
    })),
    [data, envelopes],
  );
  return { subjects, error, retry };
}

/** The dates somebody narrowed a page to. They're in the address, so a link or the back button keeps them. */
export function usePeriod() {
  const params = useSearchParams();
  const [start, end] = [params.get("startDate"), params.get("endDate")];
  const query = new URLSearchParams([...params].filter(([key]) => ["dateRange", "startDate", "endDate"].includes(key)));
  function change(values: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    window.history.replaceState(null, "", `${window.location.pathname}${next.size ? `?${next}` : ""}`);
  }
  const filter = (
    <DateRangeFilter
      start={parseLocalDate(start || "") || undefined}
      end={parseLocalDate(end || "") || undefined}
      preset={{
        value: params.get("dateRange") || (start || end ? "custom" : "all"),
        onChange: (value) => {
          if (value === "custom") return change({ dateRange: value });
          const range = reviewDatePreset(value);
          change({ dateRange: value === "all" ? null : value, startDate: range.start, endDate: range.end });
        },
      }}
      onChange={(from, to) => change({ dateRange: "custom", startDate: from ? formatLocalDate(from) : null, endDate: to ? formatLocalDate(to) : null })}
    />
  );
  return { start, end, filter, clear: () => change({ dateRange: null, startDate: null, endDate: null }), withPeriod: (path: string) => (query.size ? `${path}${path.includes("?") ? "&" : "?"}${query}` : path) };
}
