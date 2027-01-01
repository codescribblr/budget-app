"use client";
import { useState } from "react";
import Link from "next/link";
import { loanPayments, type RetirementFacts } from "@/lib/retirement/facts";
import type { Check, Named } from "@/lib/retirement/insights";
import type { RetirementPlan } from "@/lib/retirement/plan";
import { about } from "@/lib/retirement/words";
import { RecordLink } from "./record-link";
import type { Change } from "./workspace";

const names = (items: { name: string }[]) => new Intl.ListFormat("en-US").format(items.map(({ name }) => name));
const SHOWN = 2;
/** Folding away a single one saves nothing. */
const folds = (count: number) => count > SHOWN + 1;
/** To the one it's about, or to the list when there are more. */
function FixLink({ kind, items, children }: { kind: "loans" | "investments"; items: Named[]; children: React.ReactNode }) {
  return items.length === 1 ? <RecordLink kind={kind} record={items[0]}>{children}</RecordLink> : <Link href={`/new/${kind}`}>{children}</Link>;
}

/** What would make the estimate better, most important first. Nothing here is hidden, only folded. */
export function Checks({ found, facts, plan, change, openAssumptions }: { found: Check[]; facts: RetirementFacts; plan: RetirementPlan; change: Change; openAssumptions: () => void }) {
  const [all, setAll] = useState(false);
  if (!found.length) return null;
  const words = (check: Check): { text: string; fix?: React.ReactNode } => {
    switch (check.id) {
      case "no-savings": return { text: "You don’t have any retirement savings recorded, so this only counts cash and what you’ll save from now on.", fix: <Link href="/new/investments">Add your accounts</Link> };
      case "no-pay": return { text: "There’s no pay in your budget, so Social Security counts as $0. Your statement at ssa.gov has the real number.", fix: <button type="button" className="nl-retire-link" onClick={openAssumptions}>Enter my benefit</button> };
      case "still-working": return { text: `This counts you as retired, but your budget still has ${about(check.amount)} a month in pay. If you’re still working, set when you plan to stop.`, fix: <button type="button" className="nl-retire-link" onClick={() => change({ retirementAge: facts.year - facts.birthYear + 1 })}>I’m still working</button> };
      case "no-payment": return { text: `${names(check.items)} ${check.items.length === 1 ? "has" : "have"} no monthly payment recorded, so ${check.items.length === 1 ? "it isn’t" : "they aren’t"} in your costs.`, fix: <FixLink kind="loans" items={check.items}>Add the payment</FixLink> };
      case "spending": {
        const real = Math.max(0, Math.round(check.actual - loanPayments(facts)));
        return { text: `Your envelopes plan ${about(check.planned)} a month, but you’ve spent about ${about(check.actual)} a month over the last ${check.months} months.`, fix: <button type="button" className="nl-retire-link" onClick={() => change({ spending: real })}>Use what I spend</button> };
      }
      case "over-budget": return { text: `Your plan uses ${about(check.amount)} a month more than comes in. This assumes your bills are covered until you retire.`, fix: <Link href="/new/budget">Review envelopes</Link> };
      case "no-growth": return { text: `${names(check.items)} ${check.items.length === 1 ? "has" : "have"} no growth rate, so ${check.items.length === 1 ? "it uses" : "they use"} your general ${plan.growth}% a year.`, fix: <FixLink kind="investments" items={check.items}>Set a rate</FixLink> };
      case "by-name": return { text: `${names(check.items)} ${check.items.length === 1 ? "looks" : "look"} like pre-tax savings, so money coming out is taxed.`, fix: <FixLink kind="investments" items={check.items}>Check {check.items.length === 1 ? "it" : "them"}</FixLink> };
      case "insurance": return { text: "Medicare starts at 65. Until then you’d likely pay for health insurance yourself, so add it to your monthly spending if you can." };
    }
  };
  const shown = all || !folds(found.length) ? found : found.slice(0, SHOWN);
  return (
    <section className="nl-panel nl-retire-checks" aria-labelledby="retire-checks-title">
      <h2 id="retire-checks-title">Worth a look</h2>
      <ul>
        {shown.map((check) => {
          const { text, fix } = words(check);
          return <li key={check.id}><p>{text}</p>{fix}</li>;
        })}
      </ul>
      {folds(found.length) && <button type="button" className="nl-retire-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${found.length - SHOWN} more`}</button>}
    </section>
  );
}
