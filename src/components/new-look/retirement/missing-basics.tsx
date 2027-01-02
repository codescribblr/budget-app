"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { parseMoney } from "@/lib/new-look";
import { budgetSaving, budgetSpending, retirementFacts } from "@/lib/retirement/facts";
import type { RetirementPage } from "@/lib/retirement/page";
import { planSettings, readPlan, STARTING_PLAN } from "@/lib/retirement/plan";
import { counts } from "@/lib/retirement/project";
import { about, roughly } from "@/lib/retirement/words";
import { budgetRequest, useBudget, useUnsavedChanges } from "../budget-context";

const needsSpending = (page: RetirementPage, year: number) =>
  readPlan(page.plan).spending === null && budgetSpending(retirementFacts(page.budgets, year - 40, year)) <= 0;
/** The estimate means nothing without an age and something to spend. Everything else has a sensible start. */
export const missingBasics = (page: RetirementPage, year: number) => page.birthYear === null || needsSpending(page, year);

/** Shows what the budget already knows, and asks only for the rest. */
export function MissingBasics({ page, year, onSaved }: { page: RetirementPage; year: number; onSaved: (change: Partial<RetirementPage>) => void }) {
  const { online } = useBudget();
  const facts = retirementFacts(page.budgets, year - 40, year);
  const askBorn = page.birthYear === null, askSpending = needsSpending(page, year);
  const [born, setBorn] = useState(""), [spending, setSpending] = useState("");
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  const busy = useRef(false);
  useUnsavedChanges(!saving && (!!born || !!spending));
  const savings = Math.max(0, facts.cash - facts.cards) + facts.holdings.reduce((sum, holding) => sum + (counts(holding, readPlan(page.plan)) ? holding.value : 0), 0);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    const birthYear = Number(born), monthly = parseMoney(spending.replace(/[$,\s]/g, ""));
    if (askBorn && !(/^\d{4}$/.test(born.trim()) && birthYear >= 1900 && birthYear <= year - 16)) return setError(`Enter the four-digit year you were born, up to ${year - 16}.`);
    if (askSpending && !(monthly && monthly > 0)) return setError("Enter about what you’d spend in a month.");
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      if (askBorn) {
        const profile = await budgetRequest<{ birth_year: number; revision: string }>("/api/user/profile", { birth_year: birthYear, expectedRevision: page.profileRevision, expectedUserId: page.userId }, "PATCH");
        onSaved({ birthYear: profile.birth_year, profileRevision: profile.revision });
      }
      if (askSpending) {
        const settings = page.plan ? { retirement_monthly_spending: monthly } : planSettings(null, { ...STARTING_PLAN, spending: monthly });
        const plan = await budgetRequest<{ settings: Record<string, unknown>; revision: string }>("/api/new/retirement", { settings, expectedRevision: page.planRevision, expectedUserId: page.userId }, "PATCH");
        onSaved({ plan: plan.settings, planRevision: plan.revision });
      }
    } catch (failure) {
      setError(failure instanceof TypeError ? "We couldn’t reach Jarback. Check your connection and try again." : (failure as Error).message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  const found = [
    { label: "Savings you could spend", value: savings > 0 ? roughly(savings) : null, none: "None yet", href: "/new/investments", add: "Add investments" },
    { label: "Saved each month", value: budgetSaving(facts, STARTING_PLAN.leftoverSaved) > 0 ? about(budgetSaving(facts, STARTING_PLAN.leftoverSaved)) : null, none: "None found" },
    { label: "Take-home pay", value: facts.workPay > 0 ? `${about(facts.workPay)} a month` : null, none: "None yet", href: "/new/income", add: "Add income" },
    { label: "Living costs", value: askSpending ? null : `${about(budgetSpending(facts))} a month`, none: "No budget amounts yet", href: "/new/budget", add: "Plan envelopes" },
  ];
  return (
    <div className="nl-retire-basics">
      <section className="nl-panel" aria-labelledby="retire-ask-title">
        <h2 id="retire-ask-title">{askBorn && askSpending ? "Two things and you’ll have an estimate" : "One thing and you’ll have an estimate"}</h2>
        <p>{askBorn && askSpending ? "The estimate depends on your age and what you spend." : askBorn ? "Everything here depends on your age." : "Your envelopes don’t say what you’d spend yet."}</p>
        <form className="nl-form" onSubmit={save} aria-busy={saving}>
          <fieldset className="nl-form" disabled={saving}>
            {askBorn && (
              <label>What year were you born?
                <input value={born} onChange={(event) => { setBorn(event.target.value); setError(""); }} inputMode="numeric" autoComplete="bday-year" maxLength={4} placeholder="1985" />
                <small>It’s saved to your profile.</small>
              </label>
            )}
            {askSpending && (
              <label>About how much would you spend in a month?
                <input value={spending} onChange={(event) => { setSpending(event.target.value); setError(""); }} inputMode="decimal" placeholder="4000" />
                <small>In today’s dollars, without loan payments. You can change it later.</small>
              </label>
            )}
          </fieldset>
          {error && <p className="nl-error" role="alert">{error}</p>}
          {!online && <p className="nl-setup-help">You’re offline. Reconnect to save.</p>}
          <div><button type="submit" className="nl-primary" disabled={saving || !online}>{saving ? "Saving…" : "See my estimate"}</button></div>
        </form>
      </section>
      <section className="nl-panel" aria-labelledby="retire-found-title">
        <h2 id="retire-found-title">Already in your budget</h2>
        <dl className="nl-retire-facts">
          {found.map(({ label, value, none, href, add }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value ? <strong>{value}</strong> : <span>{none}</span>}{!value && href && <Link href={href}>{add}</Link>}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
