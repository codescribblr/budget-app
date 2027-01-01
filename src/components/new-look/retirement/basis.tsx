"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { parseMoney } from "@/lib/new-look";
import { budgetSaving, budgetSpending, leftOver, payoff, type RetirementFacts } from "@/lib/retirement/facts";
import type { RetirementPage } from "@/lib/retirement/page";
import type { RetirementPlan, SocialSecurityLevel } from "@/lib/retirement/plan";
import { isRetired } from "@/lib/retirement/insights";
import { currentAge, fullSocialSecurity, isCollecting } from "@/lib/retirement/project";
import { about, roughly, socialSecurityWords } from "@/lib/retirement/words";
import { WHAT_COUNTS } from "../home-net-worth";
import { NativeSelect } from "../native-select";
import { SetupDialog } from "../setup-dialog";
import { RecordLink } from "./record-link";
import type { Change } from "./workspace";

/** What the budget already knows, each with the place to fix it. */
export function FromYourBudget({ facts, plan, page, change }: { facts: RetirementFacts; plan: RetirementPlan; page: RetirementPage; change: Change }) {
  const spendable = facts.holdings.filter(({ kind, value }) => kind !== "kept" && value > 0), kept = facts.holdings.filter(({ kind, value }) => kind === "kept" && value > 0);
  const selling = new Set(plan.events.flatMap(({ type, assetId, year }) => (type === "liquidation" && assetId !== undefined && year >= facts.year ? [assetId] : [])));
  const loanEnd = (debt: RetirementFacts["debts"][number]) => {
    const path = payoff(debt, facts.year, 60);
    return !path ? "No payment recorded" : path.clear === null ? "Never paid off at this rate" : `Paid off in ${path.clear - 1}`;
  };
  return (
    <section className="nl-panel" aria-labelledby="retire-budget-title">
      <h2 id="retire-budget-title">From your budget</h2>
      <dl className="nl-retire-facts">
        <div><dt>Born</dt><dd><strong>{facts.birthYear}</strong><Link href="/new/settings/profile">Change</Link></dd></div>
        {page.budgetCount > 1 && <div><dt>Budgets that count</dt><dd><strong>{page.budgets.map(({ name }) => name).join(", ")}</strong><Link href={WHAT_COUNTS}>Change</Link></dd></div>}
        {(facts.workPay >= 1 || !isRetired(facts, plan)) && <div><dt>Take-home pay</dt><dd><strong>{about(facts.workPay)} a month</strong><Link href="/new/income">Income</Link></dd></div>}
        <div><dt>Living costs</dt><dd><strong>{about(budgetSpending(facts))} a month</strong><Link href="/new/budget">Envelopes</Link></dd></div>
        {!isRetired(facts, plan) && <div><dt>Saved for retirement</dt><dd><strong>{about(budgetSaving(facts, plan.leftoverSaved))} a month</strong><Link href="/new/goals">Goals</Link></dd></div>}
        {facts.lasting.map(({ name, monthly, assetId, socialSecurity }) => <div key={`${name}-${assetId}`}><dt>{name}<small>{isRetired(facts, plan) ? "" : "Keeps coming after you retire. "}{socialSecurity ? "Rises with prices." : "We assume it rises with prices."}</small></dt><dd><strong>{about(monthly)} a month</strong><Link href="/new/income">Income</Link></dd></div>)}
        <div><dt>Cash{facts.cards > 0 ? ", less what you owe on cards" : ""}</dt><dd><strong>{about(facts.cash - facts.cards)}</strong><Link href="/new/accounts">Accounts</Link></dd></div>
      </dl>
      <h3>Savings and investments</h3>
      {spendable.length ? (
        <ul className="nl-retire-holdings">
          {spendable.map((holding) => {
            const counts = !plan.excluded.includes(holding.id);
            return (
              <li key={holding.id}>
                <span><RecordLink kind="investments" record={holding}>{holding.name}</RecordLink><small>{holding.growth ?? plan.growth}% a year{holding.growth === null ? " (your general rate)" : ""}{holding.kind === "pretax" ? ", taxed when it comes out" : ""}</small></span>
                <strong>{roughly(holding.value)}</strong>
                <Switch className="nl-switch" checked={counts} aria-label={`Count ${holding.name}`} onCheckedChange={(on) => change({ excluded: on ? plan.excluded.filter((id) => id !== holding.id) : [...plan.excluded, holding.id] })} />
              </li>
            );
          })}
        </ul>
      ) : <p className="nl-setup-help">None recorded. <Link href="/new/investments">Add your accounts</Link></p>}
      {kept.length > 0 && (
        <>
          <h3>Only counts if you sell it</h3>
          <ul className="nl-retire-holdings">
            {kept.map((holding) => <li key={holding.id}><span><RecordLink kind="investments" record={holding}>{holding.name}</RecordLink><small>{selling.has(holding.id) ? "You plan to sell it" : "Not counted now"}</small></span><strong>{roughly(holding.value)}</strong></li>)}
          </ul>
        </>
      )}
      {facts.debts.length > 0 && (
        <>
          <h3>Loans</h3>
          <ul className="nl-retire-holdings">
            {facts.debts.map((debt) => <li key={debt.id}><span><RecordLink kind="loans" record={debt}>{debt.name}</RecordLink><small>{loanEnd(debt)}{debt.payment !== null ? `, ${about(debt.payment)} a month` : ""}</small></span><strong>{roughly(debt.balance)}</strong></li>)}
          </ul>
        </>
      )}
    </section>
  );
}

/** Once it's in the budget, the only question left is a cut. */
const collectedLevel = (plan: RetirementPlan): SocialSecurityLevel => (plan.socialSecurity === "reduced" ? "reduced" : "full");
const percent = (value: number) => `${value}%`;
/** What we can't know. Each one starts somewhere sensible and can be changed. */
export function Assumptions({ plan, facts, open }: { plan: RetirementPlan; facts: RetirementFacts; open: () => void }) {
  const benefit = fullSocialSecurity(facts, plan);
  const rows: { label: string; value: string; why: string }[] = [
    { label: "Plan through age", value: `${Math.max(plan.throughAge, currentAge(facts))}`, why: "How long the money should last." },
    { label: "Investments grow", value: `${percent(plan.growth)} a year`, why: "For accounts without their own rate. Before inflation." },
    { label: "Cash earns", value: `${percent(plan.cashGrowth)} a year`, why: "Raise it if most of your cash earns more." },
    { label: "Prices rise", value: `${percent(plan.inflation)} a year`, why: "Social Security’s own long-run estimate is 2.4%." },
    ...(isRetired(facts, plan) ? [] : [{ label: "Your pay and saving rise", value: `${percent(plan.raises)} a year`, why: "Until you retire." }]),
    { label: "Tax on money taken out", value: percent(plan.tax), why: "On pre-tax savings and most Social Security, plus 10% on pre-tax savings before 59½." },
    isCollecting(facts) ? { label: "Social Security", value: socialSecurityWords[collectedLevel(plan)], why: "You already get it, so it comes from your budget’s income." } : { label: "Social Security you’ll get", value: socialSecurityWords[plan.socialSecurity], why: plan.socialSecurity === "none" ? "You chose to leave it out." : plan.socialSecurityAmount !== null ? `${about(plan.socialSecurityAmount / 12)} a month at full retirement age, which you entered.` : `${about(benefit / 12)} a month at full retirement age, estimated from your pay.` },
    { label: "Pension and other income", value: `${about(plan.otherIncome / 12)} a month`, why: "After tax, on top of anything in your budget." },
  ];
  return (
    <section className="nl-panel" aria-labelledby="retire-assumptions-title">
      <div className="nl-section-title"><h2 id="retire-assumptions-title">What we’ve assumed</h2><button type="button" className="nl-secondary" onClick={open}>Change</button></div>
      <dl className="nl-retire-facts">{rows.map(({ label, value, why }) => <div key={label}><dt>{label}<small>{why}</small></dt><dd><strong>{value}</strong></dd></div>)}</dl>
      <details className="nl-retire-how">
        <summary>How the estimate works</summary>
        <p>It goes year by year. Until you retire, your pay covers your bills and your savings grow. After that, your bills are paid from Social Security and other income first, then cash, then regular investments, then pre-tax accounts like a 401(k).</p>
        <p>From age 73 or 75, the law makes you take some money out of pre-tax accounts each year. That’s included, using the IRS table for 2025.</p>
        <p>Social Security uses the 2027 formula and your pay today. Your own statement at ssa.gov is more exact.</p>
      </details>
      <Link className="nl-retire-more" href="/new/reports/net-worth">See your net worth over time <ArrowRight size={14} aria-hidden="true" /></Link>
    </section>
  );
}

type Field = "throughAge" | "growth" | "cashGrowth" | "inflation" | "raises" | "tax";
const fields: { key: Field; label: string; low: number; high: number; unit: string }[] = [
  { key: "throughAge", label: "Plan through age", low: 30, high: 120, unit: "" },
  { key: "growth", label: "Investments grow (% a year)", low: 0, high: 15, unit: "%" },
  { key: "cashGrowth", label: "Cash earns (% a year)", low: 0, high: 15, unit: "%" },
  { key: "inflation", label: "Prices rise (% a year)", low: 0, high: 15, unit: "%" },
  { key: "raises", label: "Your pay and saving rise (% a year)", low: 0, high: 15, unit: "%" },
  { key: "tax", label: "Tax on money taken out (%)", low: 0, high: 50, unit: "%" },
];

export function AssumptionsDialog({ plan, facts, change, onClose }: { plan: RetirementPlan; facts: RetirementFacts; change: Change; onClose: () => void }) {
  const [initial] = useState(() => ({
    ...(Object.fromEntries(fields.map(({ key }) => [key, String(plan[key])])) as Record<Field, string>),
    level: isCollecting(facts) ? collectedLevel(plan) : plan.socialSecurity, benefit: plan.socialSecurityAmount === null ? "" : String(Math.round(plan.socialSecurityAmount / 12)), other: plan.otherIncome ? String(Math.round(plan.otherIncome / 12)) : "", leftover: String(plan.leftoverSaved),
  }));
  const [draft, setDraft] = useState(initial);
  const set = (next: Partial<typeof draft>) => setDraft((before) => ({ ...before, ...next }));
  const estimate = fullSocialSecurity(facts, { ...plan, socialSecurityAmount: null });
  const spare = Math.max(0, leftOver(facts));

  async function save() {
    const next: Partial<RetirementPlan> = {};
    for (const { key, label, low, high, unit } of fields) {
      if (draft[key] === initial[key]) continue;
      const value = draft[key].trim() === "" ? NaN : Number(draft[key]);
      if (!(value >= low && value <= high) || (key === "throughAge" && !Number.isInteger(value))) throw new Error(`${label.replace(/ \(.*/, "")}: enter a number from ${low} to ${high}${unit}.`);
      if (key === "throughAge" && value <= Math.max(currentAge(facts), plan.retirementAge)) throw new Error(`Plan through an age past ${Math.max(currentAge(facts), plan.retirementAge)}.`);
      next[key] = value;
    }
    const monthly = (text: string) => parseMoney(text.replace(/[$,\s]/g, ""));
    if (draft.benefit !== initial.benefit) {
      const value = draft.benefit.trim() ? monthly(draft.benefit) : null;
      if (draft.benefit.trim() && (value === null || value < 0)) throw new Error("Social Security: enter a monthly amount, or leave it blank for our estimate.");
      next.socialSecurityAmount = value === null ? null : value * 12;
    }
    if (draft.other !== initial.other) {
      const value = draft.other.trim() ? monthly(draft.other) : 0;
      if (value === null || value < 0) throw new Error("Pension and other income: enter a monthly amount.");
      next.otherIncome = value * 12;
    }
    if (draft.leftover !== initial.leftover) {
      const value = draft.leftover.trim() === "" ? NaN : Number(draft.leftover);
      if (!(value >= 0 && value <= 100)) throw new Error("Enter how much of what’s left over you’d save, from 0 to 100%.");
      next.leftoverSaved = value;
    }
    if (draft.level !== initial.level) next.socialSecurity = draft.level;
    if (Object.keys(next).length) change(next);
  }
  return (
    <SetupDialog
      title="Change what we’ve assumed" description="You’ll see what it does right away. It isn’t saved until you save your plan."
      dirty={JSON.stringify(draft) !== JSON.stringify(initial)} canEdit saveLabel="Update the estimate" onSave={save} onClose={onClose}
    >
      <div className="nl-setup-field-grid">
        {fields.map(({ key, label }) => <label key={key}>{label}<input value={draft[key]} onChange={(event) => set({ [key]: event.target.value })} inputMode="decimal" /></label>)}
      </div>
      <label>How much Social Security should we count?
        <NativeSelect value={draft.level} onChange={(event) => set({ level: event.target.value as SocialSecurityLevel })}>
          {(isCollecting(facts) ? (["full", "reduced"] as const) : (Object.keys(socialSecurityWords) as SocialSecurityLevel[])).map((level) => <option key={level} value={level}>{socialSecurityWords[level]}</option>)}
        </NativeSelect>
        <small>Its trustees expect to be able to pay 78% of benefits from 2033 if Congress changes nothing.</small>
      </label>
      <div className="nl-setup-field-grid">
        {!isCollecting(facts) && <label>Social Security a month, at full retirement age
          <input value={draft.benefit} onChange={(event) => set({ benefit: event.target.value })} inputMode="decimal" placeholder={estimate > 0 ? String(Math.round(estimate / 12)) : "2000"} />
          <small>From your statement at ssa.gov. Leave it blank to use our estimate{estimate > 0 ? ` of ${about(estimate / 12)}` : ""}.</small>
        </label>}
        <label>Pension and other income a month
          <input value={draft.other} onChange={(event) => set({ other: event.target.value })} inputMode="decimal" placeholder="0" />
          <small>After tax, starting when you retire. Leave out anything already in your budget’s income.</small>
        </label>
      </div>
      {plan.saving === null && (
        <label>How much of what your budget leaves over do you save? (%)
          <input value={draft.leftover} onChange={(event) => set({ leftover: event.target.value })} inputMode="decimal" />
          <small>{spare > 0 ? `Your pay comes to about ${about(spare)} a month more than your envelopes need.` : "Your budget doesn’t leave anything over right now."}</small>
        </label>
      )}
    </SetupDialog>
  );
}
