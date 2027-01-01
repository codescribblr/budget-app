import { budgetSaving, budgetSpending, leftOver, payoff, type RetirementFacts } from "./facts";
import type { RetirementPlan } from "./plan";
import { isCollecting, currentAge, fullSocialSecurity, project, type Projection, type YearPoint } from "./project";
import { LATEST_CLAIM } from "./rules";

/** Points a year taken off, or added to, every growth rate. */
export const MARKET_SWING = 2;
/** Past this, "when could I retire" stops being a useful question. */
export const LATEST_RETIREMENT = 80;

export type Standing = "on-track" | "tight" | "short";
export interface Outlook {
  expected: Projection;
  cautious: Projection;
  better: Projection;
  standing: Standing;
  /** The youngest age that lasts in each case. Null when nothing up to 80 does. All of it is null without a job to retire from. */
  earliest: { expected: number | null; cautious: number | null } | null;
}

/** The youngest retirement age whose money lasts. */
export function earliestAge(facts: RetirementFacts, plan: RetirementPlan, shift = 0): number | null {
  for (let age = currentAge(facts); age <= Math.min(LATEST_RETIREMENT, plan.throughAge); age++)
    if (project(facts, { ...plan, retirementAge: age }, shift).runsOut === null) return age;
  return null;
}
export const isRetired = (facts: RetirementFacts, plan: RetirementPlan) => currentAge(facts) >= plan.retirementAge;

export function outlook(facts: RetirementFacts, plan: RetirementPlan): Outlook {
  const expected = project(facts, plan), cautious = project(facts, plan, -MARKET_SWING), better = project(facts, plan, MARKET_SWING);
  return {
    expected, cautious, better,
    standing: expected.runsOut !== null ? "short" : cautious.runsOut !== null ? "tight" : "on-track",
    earliest: isRetired(facts, plan) && facts.workPay < 1 ? null : { expected: earliestAge(facts, plan), cautious: earliestAge(facts, plan, -MARKET_SWING) },
  };
}

/** The smallest amount, to the next $10 a month, that makes the money last. Null when nothing up to `most` does. */
function smallest(most: number, lasts: (amount: number) => boolean) {
  let low = 0, high = Math.ceil(most / 10);
  if (high < 1 || !lasts(high * 10)) return null;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (lasts(middle * 10)) high = middle; else low = middle;
  }
  return high * 10;
}
/** Three ways to make the picked age last, each on its own. `shift` picks the case to solve for. */
export function waysToClose(facts: RetirementFacts, plan: RetirementPlan, shift = 0) {
  const lasts = (change: Partial<RetirementPlan>) => project(facts, { ...plan, ...change }, shift).runsOut === null;
  const spending = plan.spending ?? budgetSpending(facts), saving = plan.saving ?? budgetSaving(facts, plan.leftoverSaved);
  const retired = isRetired(facts, plan);
  return {
    later: retired ? null : earliestAge(facts, plan, shift),
    save: retired ? null : smallest(Math.max(2_000, facts.workPay), (amount) => lasts({ saving: saving + amount })),
    // Nobody can plan on living on less than half of what they spend.
    spend: smallest(Math.floor(spending / 20) * 10, (amount) => lasts({ spending: Math.max(0, spending - amount) })),
  };
}

export type LeverId = "save" | "leftover" | "spend" | "later" | "claim" | "sell" | "loan" | "benefit-cut" | "prices" | "longer";
export interface Lever {
  id: LeverId;
  /** A number the wording needs: dollars a month, years, or an age. */
  amount: number;
  name?: string;
  change: Partial<RetirementPlan>;
  /** Something they could do, or something that could happen to them. */
  theirs: boolean;
  effect: Effect;
}
export type Effect =
  /** Years sooner they could retire. Negative is later. */
  | { kind: "retire"; years: number }
  /** Years longer the money lasts at the picked age. `always` when it now makes it, or no longer does. */
  | { kind: "lasts"; years: number; always: boolean }
  /** More or less left at the end. */
  | { kind: "left"; amount: number };

const round = (amount: number, to: number) => Math.round(amount / to) * to;

/** Years matter more than dollars, and when they could retire matters most. */
const weight = ({ kind }: Effect) => ({ retire: 2, lasts: 1, left: 0 })[kind];
const size = (effect: Effect) => Math.abs(effect.kind === "left" ? effect.amount : effect.years);

/** What would change the answer most on these numbers, biggest first. Each is measured on its own, against this plan. */
export function levers(facts: RetirementFacts, plan: RetirementPlan, { expected, earliest }: Pick<Outlook, "expected" | "earliest">): Lever[] {
  const retired = isRetired(facts, plan), retires = facts.birthYear + plan.retirementAge;
  const saving = plan.saving ?? budgetSaving(facts, plan.leftoverSaved), spending = plan.spending ?? budgetSpending(facts);
  const spare = plan.saving === null ? round((Math.max(0, leftOver(facts)) * (100 - plan.leftoverSaved)) / 100, 10) : 0;
  const tries: Omit<Lever, "effect">[] = [];
  const add = (id: LeverId, amount: number, change: Partial<RetirementPlan>, theirs = true, name?: string) => tries.push({ id, amount, change, theirs, name });

  if (!retired) {
    if (spare >= 50) add("leftover", spare, { saving: saving + spare });
    const more = Math.max(100, round(facts.workPay * 0.05, 50));
    add("save", more, { saving: saving + more });
    add("later", 2, { retirementAge: plan.retirementAge + 2 });
    const ending = facts.debts.flatMap((debt) => {
      const clear = payoff(debt, facts.year, Math.max(1, retires - facts.year))?.clear;
      return debt.payment && clear && clear < retires ? [{ payment: debt.payment, name: debt.name }] : [];
    }).sort((a, b) => b.payment - a.payment);
    if (ending.length && !plan.savePaidOffLoans) add("loan", ending.reduce((sum, { payment }) => sum + payment, 0), { savePaidOffLoans: true }, true, ending.length === 1 ? ending[0].name : undefined);
  }
  const less = round(spending * 0.1, 10);
  if (less >= 10) add("spend", less, { spending: spending - less });
  const benefit = plan.socialSecurity !== "none" && fullSocialSecurity(facts, plan) > 0;
  if (benefit && expected.claimAge < LATEST_CLAIM && currentAge(facts) < expected.claimAge) add("claim", LATEST_CLAIM, { socialSecurityAge: LATEST_CLAIM });
  const property = facts.holdings.filter(({ id, kind, property }) => property && kind === "kept" && !plan.excluded.includes(id) && !plan.events.some(({ type, assetId }) => type === "liquidation" && assetId === id))
    .sort((a, b) => b.value - a.value)[0];
  if (property) add("sell", property.value, { events: [...plan.events, { id: `event-sale-${property.id}`, type: "liquidation", year: Math.max(retires, facts.year), assetId: property.id }] }, true, property.name);
  if (plan.socialSecurity === "full" ? benefit || isCollecting(facts) : isCollecting(facts) && plan.socialSecurity !== "reduced") add("benefit-cut", 78, { socialSecurity: "reduced" }, false);
  add("prices", 1, { inflation: plan.inflation + 1 }, false);
  add("longer", 5, { throughAge: plan.throughAge + 5 }, false);

  const end = (projection: Projection, through: number) => projection.runsOut ?? through + 1;
  return tries.flatMap((lever) => {
    const next = { ...plan, ...lever.change }, after = project(facts, next);
    let effect: Effect | null = null;
    if (earliest?.expected && lever.id !== "later") {
      const age = earliestAge(facts, next);
      const years = earliest.expected - (age ?? LATEST_RETIREMENT + 1);
      if (years) effect = { kind: "retire", years };
    }
    if (!effect && (expected.runsOut !== null || after.runsOut !== null)) {
      const years = end(after, next.throughAge) - end(expected, lever.id === "longer" && after.runsOut !== null && expected.runsOut === null ? next.throughAge : plan.throughAge);
      if (years) effect = { kind: "lasts", years, always: after.runsOut === null || expected.runsOut === null };
    }
    // Money that's still growing looks better the longer somebody lives, which isn't worth saying.
    if (!effect && lever.id === "longer") return [];
    const left = after.margin - expected.margin;
    effect ??= { kind: "left", amount: round(left, 1_000) };
    return size(effect) ? [{ lever: { ...lever, effect }, left: Math.abs(left) }] : [];
  }).sort((a, b) => weight(b.lever.effect) - weight(a.lever.effect) || size(b.lever.effect) - size(a.lever.effect) || b.left - a.left).map(({ lever }) => lever);
}

export interface Stage { point: YearPoint; why: "retired" | "social-security" | "loans" | "later" }
/** The years that look different from the one before: retiring, Social Security starting, the last loan paid off. */
export function stages({ points }: Projection): Stage[] {
  const after = points.filter(({ retired }) => retired);
  if (!after.length) return [];
  const found: Stage[] = [{ point: after[0], why: "retired" }];
  const benefits = after.find(({ socialSecurity }) => socialSecurity > 0);
  if (benefits && benefits.age > after[0].age) found.push({ point: benefits, why: "social-security" });
  const clear = after[0].loans > 0 ? after.find(({ loans }) => loans < 1) : undefined;
  if (clear && !found.some(({ point }) => point.age === clear.age)) found.push({ point: clear, why: "loans" });
  const old = after.find(({ age }) => age === 85);
  if (found.length === 1 && old && old.age > after[0].age) found.push({ point: old, why: "later" });
  return found.sort((a, b) => a.point.age - b.point.age);
}

/** Enough of a record to link to it. */
export interface Named { id: number; budgetId: number; name: string }
export type Check =
  | { id: "no-savings" | "no-pay" | "insurance" }
  | { id: "over-budget" | "still-working"; amount: number }
  | { id: "no-growth" | "by-name" | "no-payment"; items: Named[] }
  | { id: "spending"; planned: number; actual: number; months: number };

/** What's missing or looks off, most important first. */
export function checks(facts: RetirementFacts, plan: RetirementPlan, spending: { monthly: number; months: number } | null): Check[] {
  const found: Check[] = [];
  const retired = isRetired(facts, plan);
  const named = (items: Named[]) => items.map(({ id, budgetId, name }) => ({ id, budgetId, name }));
  if (!facts.holdings.some(({ kind, value }) => kind !== "kept" && value > 0)) found.push({ id: "no-savings" });
  if (!retired && facts.workGross <= 0 && plan.socialSecurityAmount === null && plan.socialSecurity !== "none" && !facts.lasting.some(({ socialSecurity }) => socialSecurity)) found.push({ id: "no-pay" });
  if (retired && facts.workPay > 1) found.push({ id: "still-working", amount: facts.workPay });
  const unknown = facts.debts.filter(({ payment, ends }) => payment === null && ends === null);
  if (unknown.length) found.push({ id: "no-payment", items: named(unknown) });
  if (spending && plan.spending === null && facts.budget > 0) {
    const planned = facts.budget - facts.goalFunding;
    if (Math.abs(spending.monthly - planned) > Math.max(100, planned * 0.1)) found.push({ id: "spending", planned, actual: spending.monthly, months: spending.months });
  }
  if (!retired && leftOver(facts) < -1 && facts.takeHome > 0) found.push({ id: "over-budget", amount: -leftOver(facts) });
  const flat = facts.holdings.filter(({ growth, value, id }) => growth === null && value > 0 && !plan.excluded.includes(id));
  if (flat.length) found.push({ id: "no-growth", items: named(flat) });
  const guessed = facts.holdings.filter(({ byName, id }) => byName && !plan.excluded.includes(id));
  if (guessed.length) found.push({ id: "by-name", items: named(guessed) });
  if (plan.retirementAge < 65 && currentAge(facts) < 65) found.push({ id: "insurance" });
  return found;
}
