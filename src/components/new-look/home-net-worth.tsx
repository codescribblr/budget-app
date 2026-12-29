"use client";
import Link from "next/link";
import { ArrowRight, ChartNoAxesCombined } from "lucide-react";
import { money } from "@/lib/new-look";
import { useNetWorth } from "./use-net-worth";
import { HomeWorthSkeleton } from "./home-skeleton";
import { BudgetSwatch } from "./budgets/swatch";

/** Where the switches are. */
export const WHAT_COUNTS = "/new/settings/account#what-counts";

export function HomeNetWorth() {
  const { data, enabled, features, loading, retry } = useNetWorth();
  if (!enabled || features.loading || features.error) return null;
  return (
    <section
      className="nl-panel nl-worth-card"
      aria-labelledby="home-worth-title"
    >
      <h2 className="nl-icon-heading" id="home-worth-title">
        <ChartNoAxesCombined
          size={21}
          className="nl-accent"
          aria-hidden="true"
        />
        Your net worth
      </h2>
      {loading ? (
        <HomeWorthSkeleton />
      ) : !data ? (
        <div role="alert">
          <p>Net worth couldn’t load.</p>
          <button className="nl-secondary" onClick={retry}>
            Try again
          </button>
        </div>
      ) : !data.budgets.length ? (
        <p>
          None of your budgets count in it yet.{" "}
          <Link href={WHAT_COUNTS}>Choose what counts</Link>
        </p>
      ) : (
        <>
          <div className="nl-worth-card-amount">
            {money(data.all.current.netWorth)}
          </div>
          <p>
            {data.budgetCount > 1
              ? `What you own, minus what you owe, in ${data.budgets.length === 1 ? data.budgets[0].name : `${data.budgets.length} budgets`}.`
              : "What you own, minus what you owe."}
          </p>
          {data.budgets.length > 1 && (
            <ul className="nl-worth-card-budgets">
              {data.budgets.map(({ id, name, color, netWorth }) => (
                <li key={id}>
                  <BudgetSwatch small name={name} color={color} />
                  <span>{name}</span>
                  <strong>{money(netWorth)}</strong>
                </li>
              ))}
            </ul>
          )}
          {data.all.change30Days && (
            <small className="nl-worth-card-change">
              {data.all.change30Days.amount > 0 ? "+" : ""}
              {money(data.all.change30Days.amount)} since{" "}
              {new Date(
                `${data.all.change30Days.baselineDate}T12:00:00`,
              ).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </small>
          )}
        </>
      )}
      <Link href="/new/reports/net-worth">
        View net worth report <ArrowRight size={15} aria-hidden="true" />
      </Link>
    </section>
  );
}
