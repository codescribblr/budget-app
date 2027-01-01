"use client";
import Link from "next/link";
import { Target } from "lucide-react";
import { useFeatures } from "@/contexts/FeatureContext";
import { homeGoals } from "@/lib/home-goals";
import type { GoalWithDetails } from "@/lib/types";
import { useBudget } from "./budget-context";
import { HomeGoalsSkeleton } from "./home-skeleton";
import { useBudgetResource } from "./use-budget-resource";
import { useEmptyLastTime } from "./use-empty-last-time";

/** The goals that need a look, or the one due next. See docs/HOME_INSIGHTS.md. */
export function HomeGoals() {
  const { data } = useBudget();
  const features = useFeatures();
  if (!data || features.loading || features.error || !features.hasPremium || !features.isFeatureEnabled("goals")) return null;
  return <Goals key={data.identity.activeAccountId} budgetId={data.identity.activeAccountId} />;
}

function Goals({ budgetId }: { budgetId: number }) {
  const { today } = useBudget();
  const { data, error, retry } = useBudgetResource<GoalWithDetails[]>(`/api/goals?accountId=${budgetId}`, ["planning", "balances", "envelopes", "transactions"]);
  const view = data && homeGoals(data, today);
  const wasEmpty = useEmptyLastTime("nl-home-goals-empty", budgetId, view && !view.goals.length);
  if (view ? !view.goals.length : wasEmpty && !error) return null;
  return (
    <section className="nl-panel nl-home-goals" aria-labelledby="home-goals-title">
      <div className="nl-section-title">
        <h2 className="nl-icon-heading" id="home-goals-title"><Target size={20} className="nl-accent" aria-hidden="true" /> Goals</h2>
        <Link href="/new/goals">All goals →</Link>
      </div>
      {view ? (
        <>
          <ul>
            {view.goals.map(({ id, name, need, percent, amount, note, href }) => (
              <li key={id} data-need={need ?? undefined}>
                <Link href={href}>{name}</Link>
                <span className="nl-home-goal-amount">{amount}</span>
                <div className="nl-goal-progress" role="progressbar" aria-label={`${name} progress`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${percent}%` }} /></div>
                <p>{note}</p>
              </li>
            ))}
          </ul>
          {view.rest && <p className="nl-home-goals-rest">{view.rest}</p>}
        </>
      ) : error ? (
        <div className="nl-home-read-error" role="alert">
          Your goals couldn’t load.{" "}
          <button type="button" className="nl-text-button" onClick={retry}>Try again</button>
        </div>
      ) : (
        <HomeGoalsSkeleton />
      )}
    </section>
  );
}
