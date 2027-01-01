"use client";
import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, SlidersHorizontal } from "lucide-react";
import { DataBoundary } from "./budget-context";
import { PageHeading } from "./common";
import { PageSkeleton } from "./page-skeleton";
import { EnvelopeReport } from "./reports/envelope-report";
import { HistoryView, useSpendingHistory } from "./reports/history";
import { readView, ReportTabs, reportUrl } from "./reports/navigation";
import { PlanReport } from "./reports/plan-check";
import { SpendingReview } from "./reports/spending";
import { TrendsReport } from "./reports/trends";

/** What each longer view offers, for a budget that doesn't have it turned on. */
const offers: Record<"trends" | "plan" | "envelope", ReactNode> = {
  trends: (
    <>
      <h2>See what’s getting more expensive</h2>
      <p>Trends compares an average month now with an earlier one, and shows the envelopes and merchants behind the difference. It comes with Advanced Reporting on Premium.</p>
    </>
  ),
  plan: (
    <>
      <h2>Find out if your plan fits your spending</h2>
      <p>Plan check counts how often you go over, and suggests amounts to change. It comes with Advanced Reporting on Premium.</p>
    </>
  ),
  envelope: (
    <>
      <h2>Get to know one envelope</h2>
      <p>See where its money goes, what’s typical, and what stands out. It comes with Advanced Reporting on Premium.</p>
    </>
  ),
};

export function GuidedBudgetReports() {
  const params = useSearchParams();
  return (
    <DataBoundary fallback={<PageSkeleton path={reportUrl({}, params.toString())} />}>
      <BudgetReportsContent params={params} />
    </DataBoundary>
  );
}
function BudgetReportsContent({ params }: { params: URLSearchParams }) {
  const view = readView(params.get("view"));
  return (
    <div className="nl-budget-reports">
      <PageHeading
        eyebrow="Reports · understand your budget"
        title="See what deserves your attention"
        description="Follow the money, notice what changed, and make a plan that fits real life."
      >
        <Link className="nl-secondary" href="/new/budget">
          <SlidersHorizontal size={16} />
          Review envelopes
        </Link>
      </PageHeading>
      <ReportTabs current={view} />
      {view === "spending" ? <SpendingReview params={params} /> : <LongerView view={view} params={params} />}
      <div className="nl-position-guidance">
        <div>
          <h2>{view === "plan" ? "A plan is a choice, not an automatic correction" : "Turn an observation into a useful change"}</h2>
          <p>
            {view === "plan"
              ? "Use history as a starting point, allow for upcoming changes, and keep the whole plan within your income."
              : "Review an envelope’s activity, adjust its monthly budget, or move existing money to cover a shortfall."}
          </p>
        </div>
        <Link className="nl-secondary" href="/new/budget">
          Review envelopes <ArrowRight size={15} />
        </Link>
      </div>
      <details className="nl-more-tools">
        <summary>More reports</summary>
        <div>
          <Link href="/reports/tags">Tag reports (classic) ↗</Link>
          <Link href="/reports/retirement-planning">
            Retirement forecast (classic) ↗
          </Link>
        </div>
      </details>
    </div>
  );
}
/** Three views of one read, so moving between them doesn't load anything again. */
function LongerView({ view, params }: { view: "trends" | "plan" | "envelope"; params: URLSearchParams }) {
  const history = useSpendingHistory("full");
  const View = { trends: TrendsReport, plan: PlanReport, envelope: EnvelopeReport }[view];
  return (
    <HistoryView history={history} offer={offers[view]} skeleton={<PageSkeleton heading={false} view={`${view}-report`} />}>
      {(ledger, coverage) => <View ledger={ledger} coverage={coverage} params={params} />}
    </HistoryView>
  );
}
