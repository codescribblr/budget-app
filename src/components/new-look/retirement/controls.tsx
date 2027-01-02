"use client";
import { useEffect, useId, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { parseMoney } from "@/lib/new-look";
import { budgetSaving, budgetSpending, type RetirementFacts } from "@/lib/retirement/facts";
import { LATEST_RETIREMENT } from "@/lib/retirement/insights";
import type { RetirementPlan } from "@/lib/retirement/plan";
import { claimAge, currentAge, fullSocialSecurity, isCollecting, shareIn, type Projection } from "@/lib/retirement/project";
import { claimingShare, EARLIEST_CLAIM, LATEST_CLAIM } from "@/lib/retirement/rules";
import { about } from "@/lib/retirement/words";
import type { Change } from "./workspace";

/** The four things people change most. Each one shows its effect right away. */
export function Controls({ facts, plan, saved, projection, change }: { facts: RetirementFacts; plan: RetirementPlan; saved: RetirementPlan; projection: Projection; change: Change }) {
  const age = currentAge(facts), retired = age >= plan.retirementAge;
  const fromBudget = Math.round(budgetSpending(facts)), savedNow = Math.round(budgetSaving(facts, plan.leftoverSaved));
  const later = plan.events.filter(({ type, year }) => type === "expense_change" && year > facts.birthYear + plan.retirementAge).sort((a, b) => a.year - b.year)[0];
  const waits = later && projection.points.some(({ held }) => held?.event === later);
  const claims = claimAge(plan), share = shareIn(plan.socialSecurity, facts.birthYear + claims), benefit = (fullSocialSecurity(facts, plan) * claimingShare(facts.birthYear, claims) * share) / 12;
  return (
    <section className="nl-panel nl-retire-controls" aria-labelledby="retire-try-title">
      <h2 id="retire-try-title">Try a change</h2>
      {(!retired || facts.workPay >= 1) && <Ages
        label="Retire at" value={Math.max(age, plan.retirementAge)} low={age} high={Math.max(LATEST_RETIREMENT, plan.retirementAge)} says={(value) => (value <= age ? "Now" : `${value}`)}
        hint={retired ? "You’d stop working right away." : `That’s ${facts.birthYear + plan.retirementAge}.`} onChange={(retirementAge) => change({ retirementAge })}
      />}
      <Dollars
        label={retired ? "Living costs a month" : "Living costs a month then"} value={Math.round(plan.spending ?? fromBudget)} onChange={(spending) => change({ spending })}
        hint={`${fromBudget < 1 ? "In today’s dollars." : plan.spending === null ? "From your envelopes." : `Your envelopes come to ${about(fromBudget)}.`} Loans, property costs and health insurance are added on top.${later ? (waits ? ` The change you saved for ${later.year} isn’t counted yet.` : ` Your plan changes it in ${later.year}.`) : ""}`}
        reset={plan.spending !== null && fromBudget > 0 ? { label: "Use my envelopes", to: () => change({ spending: null }) } : undefined}
      />
      {!retired && (
        <Dollars
          label="Save each month until then" value={Math.round(plan.saving ?? savedNow)} onChange={(saving) => change({ saving })}
          hint={savingHint(facts, plan)}
          reset={plan.saving !== null ? { label: saved.saving === null ? "Go back to my budget" : "Use my budget", to: () => change({ saving: null }) } : undefined}
        />
      )}
      {!isCollecting(facts) && plan.socialSecurity !== "none" && (
        <Ages
          label="Start Social Security at" value={plan.socialSecurityAge} low={EARLIEST_CLAIM} high={LATEST_CLAIM} says={String}
          hint={benefit <= 0 ? "Nothing estimated without pay in your budget." : `About ${about(benefit)} a month${share === 0.5 ? ", counting half of it" : share < 1 ? `, counting ${Math.round(share * 100)}% of it` : ""}${claims > plan.socialSecurityAge ? `, from ${claims} because you’d still be working` : ""}.`}
          onChange={(socialSecurityAge) => change({ socialSecurityAge })}
        />
      )}
    </section>
  );
}

function savingHint(facts: RetirementFacts, plan: RetirementPlan) {
  const from = [facts.paycheckSaving > 0 ? `${about(facts.paycheckSaving)} from your paycheck` : "", facts.goalSaving > 0 ? `${about(facts.goalSaving)} to retirement goals` : "", plan.leftoverSaved > 0 ? `${plan.leftoverSaved}% of what’s left over` : ""].filter(Boolean);
  if (!from.length) return plan.saving === null ? "We didn’t find any retirement saving in your budget." : "We didn’t find any retirement saving in your budget, so this is your own number.";
  return `From your budget: ${new Intl.ListFormat("en-US").format(from)}.${plan.saving === null && facts.paycheckSaving > 0 ? " If your employer puts money in too, add that." : ""}`;
}

export function Ages({ label, value, low, high, says, hint, onChange }: { label: string; value: number; low: number; high: number; says: (value: number) => string; hint: string; onChange: (value: number) => void }) {
  const id = useId();
  return (
    <div className="nl-retire-control">
      <div className="nl-retire-control-top"><label htmlFor={id}>{label}</label><output htmlFor={id}>{says(value)}</output></div>
      <div className="nl-retire-slide">
        <button type="button" className="nl-icon-button" aria-label={`${label}: a year earlier`} disabled={value <= low} onClick={() => onChange(value - 1)}><Minus size={16} aria-hidden="true" /></button>
        <input type="range" id={id} min={low} max={high} step={1} value={value} aria-valuetext={says(value)} aria-describedby={`${id}-hint`} onChange={(event) => onChange(Number(event.target.value))} />
        <button type="button" className="nl-icon-button" aria-label={`${label}: a year later`} disabled={value >= high} onClick={() => onChange(value + 1)}><Plus size={16} aria-hidden="true" /></button>
      </div>
      <p id={`${id}-hint`} className="nl-setup-help">{hint}</p>
    </div>
  );
}

const STEP = 50;
function Dollars({ label, value, hint, reset, onChange }: { label: string; value: number; hint: string; reset?: { label: string; to: () => void }; onChange: (value: number) => void }) {
  const id = useId();
  /** What's in the box while they type, which isn't always a number yet. */
  const [typed, setTyped] = useState<string | null>(null);
  // The slider's end stays put while it moves, and grows when a bigger number comes from somewhere else.
  const [high, setHigh] = useState(() => roomFor(value));
  useEffect(() => { if (value > high) setHigh(roomFor(value)); }, [value, high]);
  const amount = typed === null ? null : parseMoney(typed.replace(/[$,\s]/g, ""));
  const wrong = typed !== null && typed.trim() !== "" && (amount === null || amount < 0);
  return (
    <div className="nl-retire-control">
      <div className="nl-retire-control-top">
        <label htmlFor={id}>{label}</label>
        <span className="nl-retire-dollars">
          <span aria-hidden="true">$</span>
          <input
            id={id} inputMode="decimal" autoComplete="off" value={typed ?? value.toLocaleString("en-US")} aria-invalid={wrong} aria-describedby={`${id}-hint`}
            onFocus={() => setTyped(String(value))} onBlur={() => setTyped(null)}
            onChange={(event) => {
              setTyped(event.target.value);
              const next = parseMoney(event.target.value.replace(/[$,\s]/g, ""));
              if (next !== null && next >= 0) onChange(next);
            }}
          />
        </span>
      </div>
      <input type="range" className="nl-retire-range-input" aria-label={label} min={0} max={high} step={STEP} value={Math.min(value, high)} aria-valuetext={about(value)} onChange={(event) => onChange(Number(event.target.value))} />
      <p id={`${id}-hint`} className="nl-setup-help">{wrong ? "Enter an amount of zero or more." : hint}{reset && !wrong && <> <button type="button" className="nl-retire-link" onClick={reset.to}>{reset.label}</button></>}</p>
    </div>
  );
}
const roomFor = (value: number) => Math.max(2_000, Math.ceil((value * 2) / 1_000) * 1_000);
