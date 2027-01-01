"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CalendarDays, PiggyBank, ReceiptText, Scale, TrendingUp, X, type LucideIcon } from "lucide-react";
import type { DashboardActivity } from "@/lib/dashboard-activity";
import type { Upcoming } from "@/lib/home-envelopes";
import { homeInsights, insightRules, type Insight, type InsightKind } from "@/lib/home-insights";
import { useBudget } from "./budget-context";
import { HomeInsightsSkeleton } from "./home-skeleton";
import { useEmptyLastTime } from "./use-empty-last-time";

const icons: Record<InsightKind, LucideIcon> = { high: TrendingUp, charge: ReceiptText, recap: CalendarDays, over: Scale, builtUp: PiggyBank };

const hiddenKey = (budgetId: number) => `nl-home-hidden:${budgetId}`;
/** Older ones can't come back, because their month or charge is in the name. */
const remembered = 40;
function readHidden(budgetId: number): string[] {
  try {
    const keys = JSON.parse(localStorage.getItem(hiddenKey(budgetId)) ?? "[]");
    return Array.isArray(keys) ? keys.filter((key) => typeof key === "string") : [];
  } catch { return []; }
}
function writeHidden(budgetId: number, keys: string[]) {
  try { localStorage.setItem(hiddenKey(budgetId), JSON.stringify(keys.slice(-remembered))); } catch { /* It's back next time. */ }
}

interface Props {
  activity: DashboardActivity | null;
  error: string | null;
  retry: () => void;
  /** Null while it loads, when it fails, or when this budget doesn't have Subscriptions & bills. */
  charges: Upcoming | null;
  /** The charges are still on their way. Waiting for them keeps the list from changing under someone's finger. */
  loading: boolean;
}

/** A few things in this person's own numbers that are different from usual. No AI. See docs/HOME_INSIGHTS.md. */
export function HomeInsights(props: Props) {
  const { data } = useBudget();
  if (!data) return null;
  return <Insights key={data.identity.activeAccountId} budgetId={data.identity.activeAccountId} {...props} />;
}

function Insights({ budgetId, activity, error, retry, charges, loading }: Props & { budgetId: number }) {
  const { data, today, canEdit } = useBudget();
  const [before] = useState(() => readHidden(budgetId));
  const [hidden, setHidden] = useState<string[]>([]);
  const ready = !!data && !!activity && !loading;
  const shown = ready
    ? homeInsights({
        categories: data.categories, spending: activity.spending, waiting: activity.waiting, today, canEdit,
        changes: charges?.changes ?? [], coming: charges?.coming ?? [],
      })
        // What was just hidden keeps its place, so nothing moves and it can be undone.
        .filter(({ key }) => !before.includes(key))
        .slice(0, insightRules.shown)
    : [];
  const wasEmpty = useEmptyLastTime("nl-home-insights-empty", budgetId, ready ? !shown.length : null);
  const failed = !activity && !!error;
  if (ready ? !shown.length : wasEmpty && !failed) return null;

  function hide(key: string, on: boolean) {
    const next = on ? [...hidden, key] : hidden.filter((other) => other !== key);
    setHidden(next);
    writeHidden(budgetId, [...before, ...next]);
  }
  return (
    <section className="nl-panel nl-home-insights" aria-labelledby="home-insights-title">
      <h2 id="home-insights-title">What stands out</h2>
      {failed ? (
        <div className="nl-home-read-error" role="alert">
          We couldn’t compare your spending.{" "}
          <button type="button" className="nl-text-button" onClick={retry}>Try again</button>
        </div>
      ) : !ready ? (
        <HomeInsightsSkeleton />
      ) : (
        <ul>
          {shown.map((insight) => <Item key={insight.key} insight={insight} hidden={hidden.includes(insight.key)} hide={(on) => hide(insight.key, on)} />)}
        </ul>
      )}
    </section>
  );
}

function Item({ insight: { kind, title, detail, href, action }, hidden, hide }: { insight: Insight; hidden: boolean; hide: (on: boolean) => void }) {
  const Icon = icons[kind];
  if (hidden)
    return (
      <li className="nl-home-insight-hidden">
        <span role="status">{kind === "charge" ? "Hidden." : "Hidden until next month."}</span>{" "}
        <button type="button" className="nl-text-button" autoFocus onClick={() => hide(false)}>Undo</button>
      </li>
    );
  return (
    <li>
      <span className="nl-home-insight-icon" aria-hidden="true"><Icon size={17} /></span>
      <div>
        <h3>{title}</h3>
        <p>{detail}</p>
        <Link href={href} scroll={!href.startsWith("/new?")}>{action}<span className="sr-only">: {title}</span> <ArrowRight size={14} aria-hidden="true" /></Link>
      </div>
      <button type="button" className="nl-icon-button" aria-label={`Hide: ${title}`} title="Hide" onClick={() => hide(true)}><X size={16} aria-hidden="true" /></button>
    </li>
  );
}
