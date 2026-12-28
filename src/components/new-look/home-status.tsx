"use client";
import Link from "next/link";
import { ArrowRight, Check, CircleAlert } from "lucide-react";
import type { DashboardActivity } from "@/lib/dashboard-activity";
import { homeStatus } from "@/lib/home-status";
import { useBudget } from "./budget-context";
import { HomeStatusSkeleton } from "./home-skeleton";

/** Whether the budget is caught up, or the one next thing to do. Nobody marks anything as done. */
export function HomeStatus({ activity, error, buffer, retry }: {
  activity: DashboardActivity | null;
  error: string | null;
  buffer: number;
  retry: () => void;
}) {
  const { data, today, canEdit } = useBudget();
  if (!data) return null;
  if (!activity)
    return (
      <section className="nl-panel nl-home-status" aria-label="Budget status" data-tour="caught-up">
        {error ? (
          <div className="nl-home-read-error" role="alert">
            We couldn’t check whether you’re caught up.{" "}
            <button type="button" className="nl-text-button" onClick={retry}>Try again</button>
          </div>
        ) : <HomeStatusSkeleton />}
      </section>
    );
  const { checks, next } = homeStatus({ ...data, available: data.summary.current_savings, buffer, activity, today });
  const left = checks.filter((check) => !check.done).length;
  return (
    <section className="nl-panel nl-home-status" aria-labelledby="home-status-title" data-tour="caught-up" data-done={!left || undefined}>
      <div className="nl-home-status-now">
        <span className="nl-home-status-mark" aria-hidden="true">{next ? <ArrowRight size={17} /> : <Check size={17} />}</span>
        <div>
          <h2 id="home-status-title">{next ? next.title : "You’re caught up"}</h2>
          <p>{next ? next.detail : checks[0].detail + " " + checks[3].detail}</p>
        </div>
        {next && canEdit && <Link className="nl-primary" href={next.href}>{next.action}</Link>}
      </div>
      <details className="nl-home-checks">
        <summary>{left > 1 ? `${left - 1} more after this` : "What we checked"}</summary>
        <ul>
          {checks.map((check) => (
            <li key={check.key} data-done={check.done || undefined}>
              {check.done ? <Check size={16} aria-hidden="true" /> : <CircleAlert size={16} aria-hidden="true" />}
              <span>
                <strong>{check.title}</strong>
                <small>{check.detail}</small>
              </span>
              {!check.done && canEdit && check !== next && <Link href={check.href}>{check.action}<span className="sr-only">: {check.title}</span></Link>}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
