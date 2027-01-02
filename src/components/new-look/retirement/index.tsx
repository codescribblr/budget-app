"use client";
import Link from "next/link";
import { ArrowRight, Palmtree } from "lucide-react";
import { retirementFacts } from "@/lib/retirement/facts";
import { readPlan } from "@/lib/retirement/plan";
import { DataBoundary, useBudget } from "../budget-context";
import { PageHeading } from "../common";
import { WHAT_COUNTS } from "../home-net-worth";
import { PageSkeleton } from "../page-skeleton";
import { MissingBasics, missingBasics } from "./missing-basics";
import { useRetirement } from "./use-retirement";
import { Workspace } from "./workspace";
import "../net-worth.css";

export function Retirement() {
  return (
    <DataBoundary>
      <RetirementContent />
    </DataBoundary>
  );
}

function RetirementContent() {
  const { page, error, loading, enabled, features, retry, keep } = useRetirement();
  const [year, month] = useBudget().today.split("-").map(Number);
  return (
    <div className="nl-retirement">
      <PageHeading eyebrow="Looking ahead" title="Retirement" description="When you could stop working, whether your money would last, and what would change that." />
      {features.loading ? (
        <PageSkeleton heading={false} view="retirement" />
      ) : features.error && !features.features.length ? (
        <Failed title="Your budget settings couldn’t load" retry={() => void features.refreshFeatures()} />
      ) : !enabled ? (
        <section className="nl-panel nl-worth-empty">
          <Palmtree size={32} aria-hidden="true" />
          <h2>See when you could retire</h2>
          <p>Retirement Planning uses the balances, pay and spending already in your budget to estimate when you could stop working. It’s part of Premium.</p>
          <Link className="nl-primary" href="/new/settings/features">Manage features <ArrowRight size={16} aria-hidden="true" /></Link>
        </section>
      ) : !page ? (
        loading ? <PageSkeleton heading={false} view="retirement" /> : <Failed title="Your retirement plan couldn’t load" detail={error} retry={retry} />
      ) : (
        <>
          {error && !loading && <p className="nl-notice" role="alert">This may be out of date. {error} <button type="button" className="nl-retire-link" onClick={retry}>Try again</button></p>}
          {!page.budgets.length ? (
            <section className="nl-panel nl-worth-empty">
              <Palmtree size={32} aria-hidden="true" />
              <h2>None of your budgets count yet</h2>
              <p>Turn on the ones that belong in your retirement plan.</p>
              <Link className="nl-primary" href={WHAT_COUNTS}>Choose what counts <ArrowRight size={16} aria-hidden="true" /></Link>
            </section>
          ) : missingBasics(page, year) ? (
            <MissingBasics page={page} year={year} onSaved={keep} />
          ) : (
            <Workspace page={page} facts={retirementFacts(page.budgets, page.birthYear!, year, month)} saved={readPlan(page.plan)} onSaved={keep} reload={retry} />
          )}
        </>
      )}
    </div>
  );
}

function Failed({ title, detail, retry }: { title: string; detail?: string; retry: () => void }) {
  return (
    <div className="nl-panel" role="alert">
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
      <button type="button" className="nl-secondary" onClick={retry}>Try again</button>
    </div>
  );
}
