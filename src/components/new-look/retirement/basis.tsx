"use client";
import { Fragment, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { parseMoney } from "@/lib/new-look";
import { budgetSaving, budgetSpending, leftOver, payoff, type Holding, type RetirementFacts } from "@/lib/retirement/facts";
import type { RetirementPage } from "@/lib/retirement/page";
import type { RetirementPlan, SocialSecurityLevel } from "@/lib/retirement/plan";
import { isRetired } from "@/lib/retirement/insights";
import { counts, currentAge, fullSocialSecurity, healthInsurance, isCollecting, mostGrowth } from "@/lib/retirement/project";
import { MEDICARE_AGE } from "@/lib/retirement/rules";
import { about, roughly, socialSecurityWords } from "@/lib/retirement/words";
import { WHAT_COUNTS } from "../home-net-worth";
import { NativeSelect } from "../native-select";
import { SetupDialog } from "../setup-dialog";
import { RecordLink } from "./record-link";
import type { Change } from "./workspace";

/** What the budget already knows, each with the place to fix it. */
export function FromYourBudget({ facts, plan, page, change }: { facts: RetirementFacts; plan: RetirementPlan; page: RetirementPage; change: Change }) {
  const accounts = facts.holdings.filter(({ kind, value }) => kind !== "thing" && value > 0), things = facts.holdings.filter(({ kind, value }) => kind === "thing" && value > 0);
  const limit = mostGrowth(plan), retired = isRetired(facts, plan), escrow = facts.debts.reduce((sum, debt) => sum + debt.escrow, 0);
  const sold = (id: number) => plan.events.find(({ type, assetId, year }) => type === "liquidation" && assetId === id && year >= facts.year)?.year;
  const count = ({ id, aside }: Holding, on: boolean) => {
    const without = (ids: number[]) => ids.filter((one) => one !== id);
    change(aside !== null ? { included: on ? [...without(plan.included), id] : without(plan.included), excluded: without(plan.excluded) } : { excluded: on ? without(plan.excluded) : [...plan.excluded, id] });
  };
  const loanEnd = (debt: RetirementFacts["debts"][number]) => {
    const path = payoff(debt, facts.year, 60);
    return !path ? "No payment recorded" : path.clear === null ? "Never paid off at this rate" : `Paid off in ${path.clear - 1}`;
  };
  const grows = ({ growth, kind }: Holding) => `${growth ?? plan.growth}% a year${growth === null ? " (your general rate)" : growth > limit ? `, counted as ${limit}%` : ""}${kind === "pretax" ? ", taxed when it comes out" : ""}`;
  return (
    <section className="nl-panel" aria-labelledby="retire-budget-title">
      <h2 id="retire-budget-title">From your budget</h2>
      <dl className="nl-retire-facts">
        <div><dt>Born</dt><dd><strong>{facts.birthYear}</strong><Link href="/new/settings/profile">Change</Link></dd></div>
        {page.budgetCount > 1 && <div><dt>Budgets that count</dt><dd><strong>{page.budgets.map(({ name }) => name).join(", ")}</strong><Link href={WHAT_COUNTS}>Change</Link></dd></div>}
        {(facts.workPay >= 1 || !retired) && <div><dt>Take-home pay</dt><dd><strong>{about(facts.workPay)} a month</strong><Link href="/new/income">Income</Link></dd></div>}
        {facts.lasting.map(({ name, monthly, assetId, socialSecurity }) => <div key={`${name}-${assetId}`}><dt>{name}<small>{assetId !== null ? "Rent keeps coming until you sell it. " : retired ? "" : "Keeps coming after you retire. "}{socialSecurity ? "Rises with prices." : "We assume it rises with prices."}</small></dt><dd><strong>{about(monthly)} a month</strong><Link href="/new/income">Income</Link></dd></div>)}
        <div><dt>Living costs<small>Your envelopes, without goals{facts.rentalCosts >= 1 || facts.debts.length ? " and the costs below" : ""}.</small></dt><dd><strong>{about(budgetSpending(facts))} a month</strong><Link href="/new/budget">Envelopes</Link></dd></div>
        {facts.rentalCosts >= 1 && <div><dt>Running your rentals<small>Until you sell them, without their loans.</small></dt><dd><strong>{about(facts.rentalCosts)} a month</strong></dd></div>}
        {escrow >= 1 && <div><dt>Property tax and insurance<small>The part of your loan payments that goes on after they’re paid off.</small></dt><dd><strong>{about(escrow)} a month</strong></dd></div>}
        {!retired && <div><dt>Saved for retirement</dt><dd><strong>{about(budgetSaving(facts, plan.leftoverSaved))} a month</strong><Link href="/new/goals">Goals</Link></dd></div>}
        <div><dt>Cash{facts.cards > 0 ? ", less what you owe on cards" : ""}</dt><dd><strong>{about(facts.cash - facts.cards)}</strong><Link href="/new/accounts">Accounts</Link></dd></div>
      </dl>
      <h3>Savings and investments</h3>
      {accounts.length ? (
        <ul className="nl-retire-holdings">
          {accounts.map((holding) => {
            const on = counts(holding, plan);
            return (
              <li key={holding.id}>
                <span><RecordLink kind="investments" record={holding}>{holding.name}</RecordLink><small>{on ? grows(holding) : holding.aside === "locked" ? "Left out, since it’s marked as hard to turn into cash" : holding.aside === "others" ? "Left out, since it looks like it’s for somebody else" : "Left out"}</small></span>
                <strong>{roughly(holding.value)}</strong>
                <Switch className="nl-switch" checked={on} aria-label={`Count ${holding.name}`} onCheckedChange={(next) => count(holding, next)} />
              </li>
            );
          })}
        </ul>
      ) : <p className="nl-setup-help">None recorded. <Link href="/new/investments">Add your accounts</Link></p>}
      {things.length > 0 && (
        <>
          <h3>Only cash once you sell it</h3>
          <ul className="nl-retire-holdings">
            {things.map((holding) => <li key={holding.id}><span><RecordLink kind="investments" record={holding}>{holding.name}</RecordLink><small>{sold(holding.id) ? `You plan to sell it in ${sold(holding.id)}` : "No plan to sell it"}{holding.growth ? `. Grows ${Math.min(holding.growth, limit)}% a year` : ""}</small></span><strong>{roughly(holding.value)}</strong></li>)}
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
  const benefit = fullSocialSecurity(facts, plan), stops = Math.max(currentAge(facts), plan.retirementAge), early = stops < MEDICARE_AGE && (facts.workPay >= 1 || plan.healthInsurance !== null);
  const people = plan.people === 1 ? "one person" : "two people";
  const rows: { label: string; value: string; why: string }[] = [
    { label: "Plan through age", value: `${Math.max(plan.throughAge, currentAge(facts))}`, why: "How long the money should last." },
    { label: "Investments grow", value: `${percent(plan.growth)} a year`, why: `For accounts without their own rate, before inflation. Nothing is counted on to grow more than ${percent(mostGrowth(plan))}.` },
    { label: "Cash earns", value: `${percent(plan.cashGrowth)} a year`, why: "Raise it if most of your cash earns more." },
    { label: "Prices rise", value: `${percent(plan.inflation)} a year`, why: "Social Security’s own long-run estimate is 2.4%." },
    ...(isRetired(facts, plan) ? [] : [{ label: "Your pay and saving rise", value: `${percent(plan.raises)} a year`, why: "Until you retire." }]),
    { label: "Tax on money taken out", value: percent(plan.tax), why: "On pre-tax savings and most Social Security, plus 10% on pre-tax savings before 59½." },
    { label: "Tax on gains", value: percent(plan.gainsTax), why: "On what you sell for more than you paid, and on what investments outside retirement accounts earn." },
    { label: "Cost of selling property", value: `${percent(plan.sellingCosts)} of the price`, why: "For agents and fees." },
    early ? { label: "Health insurance before 65", value: `${about(healthInsurance(stops, plan))} a month`, why: plan.healthInsurance === null ? `The average price for ${people} at ${stops}, without any help paying for it. It rises with age.` : "You entered this." } : { label: "Health insurance from 65", value: `${about(healthInsurance(MEDICARE_AGE, plan))} a month`, why: `Medicare Part B for ${people}.` },
    isCollecting(facts) ? { label: "Social Security", value: socialSecurityWords[collectedLevel(plan)], why: "You already get it, so it comes from your budget’s income." } : { label: "Social Security you’ll get", value: socialSecurityWords[plan.socialSecurity], why: plan.socialSecurity === "none" ? "You chose to leave it out." : plan.socialSecurityAmount !== null ? `${about(plan.socialSecurityAmount / 12)} a month at full retirement age, which you entered.` : `${about(benefit / 12)} a month at full retirement age, estimated from your pay.` },
    { label: "Pension and other income", value: `${about(plan.otherIncome / 12)} a month`, why: "After tax, on top of anything in your budget." },
  ];
  return (
    <section className="nl-panel" aria-labelledby="retire-assumptions-title">
      <div className="nl-section-title"><h2 id="retire-assumptions-title">What we’ve assumed</h2><button type="button" className="nl-secondary" onClick={open}>Change</button></div>
      <dl className="nl-retire-facts">{rows.map(({ label, value, why }) => <div key={label}><dt>{label}<small>{why}</small></dt><dd><strong>{value}</strong></dd></div>)}</dl>
      <details className="nl-retire-how">
        <summary>How the estimate works</summary>
        <p>It goes year by year. Until you retire, your pay covers your bills and your savings grow. After that, rent, pensions and Social Security pay first. What they don’t cover comes out of cash, then regular investments, then pre-tax accounts like a 401(k), then health savings.</p>
        <p>Property isn’t money you can spend until you sell it. When you do, we take off selling costs, the loan and the tax on the gain, and only what’s left counts.</p>
        <p>Taking money out of a 401(k) before 59½ costs an extra 10%, and out of health savings before 65 an extra 20%. Both are included, even though some people can avoid the 10%, like when they leave a job at 55 or later. So is the money the law makes you take out of pre-tax accounts each year from 73 or 75, using the IRS table for 2025.</p>
        <p>Social Security uses the 2027 formula and your pay today. Your own statement at ssa.gov is more exact.</p>
      </details>
      <Link className="nl-retire-more" href="/new/reports/net-worth">See your net worth over time <ArrowRight size={14} aria-hidden="true" /></Link>
    </section>
  );
}

type Field = "throughAge" | "growth" | "growthLimit" | "cashGrowth" | "inflation" | "raises" | "tax" | "gainsTax" | "sellingCosts";
const fields: { title: string; items: { key: Field; label: string; low: number; high: number; unit: string; hint?: string }[] }[] = [
  {
    title: "Growth and prices", items: [
      { key: "growth", label: "Investments grow (% a year)", low: 0, high: 15, unit: "%", hint: "For accounts without their own rate." },
      { key: "growthLimit", label: "Count on at most (% a year)", low: 0, high: 15, unit: "%", hint: "For anything with a higher rate of its own." },
      { key: "cashGrowth", label: "Cash earns (% a year)", low: 0, high: 15, unit: "%" },
      { key: "inflation", label: "Prices rise (% a year)", low: 0, high: 15, unit: "%" },
      { key: "raises", label: "Your pay and saving rise (% a year)", low: 0, high: 15, unit: "%" },
      { key: "throughAge", label: "Plan through age", low: 30, high: 120, unit: "" },
    ],
  },
  {
    title: "Taxes and selling", items: [
      { key: "tax", label: "Tax on money taken out (%)", low: 0, high: 50, unit: "%", hint: "From a 401(k) and the like." },
      { key: "gainsTax", label: "Tax on gains (%)", low: 0, high: 50, unit: "%", hint: "Federal. Add your state’s if it has one." },
      { key: "sellingCosts", label: "Cost of selling property (%)", low: 0, high: 30, unit: "%", hint: "Agents usually take 3 to 8%, and fees another 2 to 4%." },
    ],
  },
];
const all = fields.flatMap(({ items }) => items);

export function AssumptionsDialog({ plan, facts, change, onClose }: { plan: RetirementPlan; facts: RetirementFacts; change: Change; onClose: () => void }) {
  const monthly = (yearly: number | null) => (yearly ? String(Math.round(yearly / 12)) : "");
  const [initial] = useState(() => ({
    ...(Object.fromEntries(all.map(({ key }) => [key, String(plan[key])])) as Record<Field, string>),
    level: isCollecting(facts) ? collectedLevel(plan) : plan.socialSecurity, benefit: plan.socialSecurityAmount === null ? "" : String(Math.round(plan.socialSecurityAmount / 12)), other: monthly(plan.otherIncome), leftover: String(plan.leftoverSaved),
    people: String(plan.people), health: plan.healthInsurance === null ? "" : String(Math.round(plan.healthInsurance)),
  }));
  const [draft, setDraft] = useState(initial);
  const set = (next: Partial<typeof draft>) => setDraft((before) => ({ ...before, ...next }));
  const estimate = fullSocialSecurity(facts, { ...plan, socialSecurityAmount: null });
  const spare = Math.max(0, leftOver(facts)), stops = Math.min(MEDICARE_AGE - 1, Math.max(currentAge(facts), plan.retirementAge)), insured = healthInsurance(stops, { ...plan, people: Number(draft.people), healthInsurance: null });

  async function save() {
    const next: Partial<RetirementPlan> = {};
    for (const { key, label, low, high, unit } of all) {
      if (draft[key] === initial[key]) continue;
      const value = draft[key].trim() === "" ? NaN : Number(draft[key]);
      if (!(value >= low && value <= high) || (key === "throughAge" && !Number.isInteger(value))) throw new Error(`${label.replace(/ \(.*/, "")}: enter a number from ${low} to ${high}${unit}.`);
      if (key === "throughAge" && value <= Math.max(currentAge(facts), plan.retirementAge)) throw new Error(`Plan through an age past ${Math.max(currentAge(facts), plan.retirementAge)}.`);
      next[key] = value;
    }
    /** A monthly amount, or null when it's blank. */
    const typed = (text: string, says: string) => {
      const value = text.trim() ? parseMoney(text.replace(/[$,\s]/g, "")) : null;
      if (text.trim() && (value === null || value < 0)) throw new Error(says);
      return value;
    };
    if (draft.benefit !== initial.benefit) {
      const value = typed(draft.benefit, "Social Security: enter a monthly amount, or leave it blank for our estimate.");
      next.socialSecurityAmount = value === null ? null : value * 12;
    }
    if (draft.other !== initial.other) next.otherIncome = (typed(draft.other, "Pension and other income: enter a monthly amount.") ?? 0) * 12;
    if (draft.health !== initial.health) next.healthInsurance = typed(draft.health, "Health insurance: enter a monthly amount, or leave it blank for our estimate.");
    if (draft.leftover !== initial.leftover) {
      const value = draft.leftover.trim() === "" ? NaN : Number(draft.leftover);
      if (!(value >= 0 && value <= 100)) throw new Error("Enter how much of what’s left over you’d save, from 0 to 100%.");
      next.leftoverSaved = value;
    }
    if (draft.people !== initial.people) next.people = Number(draft.people);
    if (draft.level !== initial.level) next.socialSecurity = draft.level;
    if (Object.keys(next).length) change(next);
  }
  return (
    <SetupDialog
      title="Change what we’ve assumed" description="You’ll see what it does right away. It isn’t saved until you save your plan."
      dirty={JSON.stringify(draft) !== JSON.stringify(initial)} canEdit saveLabel="Update the estimate" onSave={save} onClose={onClose}
    >
      {fields.map(({ title, items }) => (
        <Fragment key={title}>
          <h3>{title}</h3>
          <div className="nl-setup-field-grid">
            {items.map(({ key, label, hint }) => <label key={key}>{label}<input value={draft[key]} onChange={(event) => set({ [key]: event.target.value })} inputMode="decimal" />{hint && <small>{hint}</small>}</label>)}
          </div>
        </Fragment>
      ))}
      <h3>Health insurance</h3>
      <div className="nl-setup-field-grid">
        <label>Who does it cover?
          <NativeSelect value={draft.people} onChange={(event) => set({ people: event.target.value })}><option value="1">Just me</option><option value="2">Two of us</option></NativeSelect>
          <small>It also decides how much gain on a home isn’t taxed.</small>
        </label>
        <label>A month, from retiring until Medicare
          <input value={draft.health} onChange={(event) => set({ health: event.target.value })} inputMode="decimal" placeholder={String(Math.round(insured))} />
          <small>For everybody it covers. Leave it blank to use the average price, about {about(insured)} at {stops} and rising with age.</small>
        </label>
      </div>
      <h3>Social Security and other income</h3>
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
