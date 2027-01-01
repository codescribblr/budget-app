import { budgetSaving, budgetSpending, payoff, type RetirementFacts } from "./facts";
import type { RetirementPlan } from "./plan";
import { claimingShare, earlyWithdrawal, EARLY_WITHDRAWAL_TAX, estimateSocialSecurity, LATEST_CLAIM, REDUCED_SOCIAL_SECURITY, requiredWithdrawal, TAXABLE_SOCIAL_SECURITY } from "./rules";

/** One year, in today's dollars. Everything but `savings` is what happens during it. */
export interface YearPoint {
  year: number;
  age: number;
  retired: boolean;
  /** Money they could spend, at the start of the year. */
  savings: number;
  living: number;
  loans: number;
  oneTime: number;
  socialSecurity: number;
  otherIncome: number;
  fromSavings: number;
  tax: number;
  saved: number;
  /** What nothing was left to pay for. */
  unmet: number;
}
export interface Projection {
  points: YearPoint[];
  /** The first age when the money doesn't cover the year, or null when it always does. */
  runsOut: number | null;
  /** Left at the end, less anything that went unpaid. It keeps moving after the money is gone, so two bad plans can be compared. */
  margin: number;
  /** When Social Security starts. Somebody still working waits, up to 70. */
  claimAge: number;
}

interface Pool { value: number; growth: number; pretax: boolean }

export const currentAge = ({ year, birthYear }: RetirementFacts) => year - birthYear;
/** Social Security that's already part of the budget's income, so it isn't estimated again. */
export const isCollecting = (facts: RetirementFacts) => facts.lasting.some(({ socialSecurity }) => socialSecurity);
/** A year of Social Security at full retirement age, in today's dollars, before any cut. */
export const fullSocialSecurity = (facts: RetirementFacts, plan: RetirementPlan) =>
  isCollecting(facts) ? 0 : plan.socialSecurityAmount ?? estimateSocialSecurity(facts.workGross, plan.retirementAge);
export const claimAge = (plan: RetirementPlan) => Math.min(LATEST_CLAIM, Math.max(plan.socialSecurityAge, plan.retirementAge));

const shareIn = (level: RetirementPlan["socialSecurity"], year: number) =>
  level === "none" ? 0 : level === "half" ? 0.5 : level === "reduced" && year >= REDUCED_SOCIAL_SECURITY.from ? REDUCED_SOCIAL_SECURITY.share / 100 : 1;

/** Walks through every year from this one. `shift` moves every growth rate but cash, in points a year. */
export function project(facts: RetirementFacts, plan: RetirementPlan, shift = 0): Projection {
  const start = currentAge(facts), years = Math.max(1, plan.throughAge - start + 1);
  const retires = facts.birthYear + plan.retirementAge;
  const grow = (rate: number) => 1 + Math.max(-100, rate + shift) / 100;
  const counted = facts.holdings.filter(({ id }) => !plan.excluded.includes(id));

  let cash = facts.cash - facts.cards;
  const pools = new Map<number | "new" | "newPretax", Pool>(counted.filter(({ kind }) => kind !== "kept").map(({ id, value, growth, kind }) => [id, { value, growth: grow(growth ?? plan.growth), pretax: kind === "pretax" }]));
  const kept = new Map(facts.holdings.filter(({ kind, id }) => kind === "kept" || plan.excluded.includes(id)).map(({ id, value, growth }) => [id, { value, growth: grow(growth ?? plan.growth) }]));
  const fresh: Pool = { value: 0, growth: grow(plan.growth), pretax: false }, freshPretax: Pool = { ...fresh, pretax: true };
  pools.set("new", fresh).set("newPretax", freshPretax);
  const loans = facts.debts.flatMap((debt) => {
    const path = payoff(debt, facts.year, years);
    return path ? [{ debt, path }] : [];
  });

  const saving = plan.saving ?? budgetSaving(facts, plan.leftoverSaved);
  const pretaxShare = saving > 0 ? Math.min(1, facts.paycheckSaving / saving) : 0;
  const benefit = fullSocialSecurity(facts, plan), claims = claimAge(plan), atClaim = claimingShare(facts.birthYear, claims);
  const spendingChanges = plan.events.filter(({ type, year }) => type === "expense_change" && year >= facts.year).sort((a, b) => a.year - b.year);
  const sold = new Set<number>();
  const points: YearPoint[] = [];
  let runsOut: number | null = null, unpaid = 0;

  const total = (pretax: boolean) => [...pools.values()].reduce((sum, pool) => sum + (pool.pretax === pretax ? pool.value : 0), 0);
  const take = (amount: number, pretax: boolean) => {
    const have = total(pretax), part = have > 0 ? Math.min(1, amount / have) : 0;
    for (const pool of pools.values()) if (pool.pretax === pretax) pool.value *= 1 - part;
    return have * part;
  };

  for (let at = 0; at < years; at++) {
    const year = facts.year + at, age = start + at, retired = year >= retires;
    const prices = (1 + plan.inflation / 100) ** at, today = (amount: number) => amount / prices;
    const events = plan.events.filter((event) => event.year === year);
    const sum = (type: string) => events.reduce((total, event) => total + (event.type === type ? event.amount ?? 0 : 0), 0);
    const savings = Math.max(0, cash + total(false) + total(true));

    for (const { type, assetId } of events) {
      if (type !== "liquidation" || assetId === undefined || sold.has(assetId)) continue;
      const from = kept.get(assetId) ?? pools.get(assetId);
      if (!from) continue;
      sold.add(assetId);
      const owed = loans.filter(({ debt }) => debt.assetId === assetId).reduce((sum, { path }) => sum + path.owed[at], 0);
      // A sale of pre-tax money is a move inside the account, not a withdrawal.
      if ("pretax" in from && from.pretax) { freshPretax.value += from.value; } else fresh.value += Math.max(0, from.value - owed);
      from.value = 0;
    }
    fresh.value += sum("windfall");

    const ongoing = (benefits: boolean) => facts.lasting.filter(({ assetId, socialSecurity }) => socialSecurity === benefits && (assetId === null || !sold.has(assetId))).reduce((sum, { monthly }) => sum + monthly * 12, 0) * prices;
    // A cut would reach people who already collect. The other levels are about a benefit that's still to come.
    const collected = ongoing(true) * (plan.socialSecurity === "reduced" ? shareIn("reduced", year) : 1), lasting = ongoing(false) + collected;
    const gone = facts.lasting.filter(({ assetId }) => assetId !== null && sold.has(assetId)).reduce((sum, { monthly }) => sum + monthly * 12, 0) * prices;
    const socialSecurity = age >= claims ? benefit * atClaim * shareIn(plan.socialSecurity, year) * prices : 0;
    const socialSecurityTax = (socialSecurity * TAXABLE_SOCIAL_SECURITY * plan.tax) / 100;
    const owing = loans.filter(({ debt }) => debt.assetId === null || !sold.has(debt.assetId));
    const loanPayments = owing.reduce((sum, { path }) => sum + path.paid[at], 0);
    const oneTime = sum("one_time_expense");

    // Spending set here starts at retirement, so a change saved for before then is already out of date.
    const change = spendingChanges.filter((event) => event.year <= year && (plan.spending === null || event.year > retires)).at(-1);
    // A change is for all spending, as in classic, so the loan payments still running then are already in it.
    const living = change
      ? Math.max(0, (change.amount ?? 0) - owing.reduce((sum, { path }) => sum + path.paid[change.year - facts.year], 0)) * (1 + plan.inflation / 100) ** (year - change.year)
      : (plan.spending ?? budgetSpending(facts)) * 12 * prices;

    const income = retired ? lasting + plan.otherIncome * prices + socialSecurity - socialSecurityTax : 0;
    let need = oneTime + (retired ? living + loanPayments - income : 0);
    let tax = retired ? socialSecurityTax : 0, drawn = 0;

    const required = requiredWithdrawal(total(true), age, facts.birthYear);
    if (required > 0) {
      const taken = take(required, true), due = (taken * plan.tax) / 100;
      tax += due;
      const used = Math.min(Math.max(0, need), taken - due);
      need -= used;
      drawn += used;
      // What isn't spent is still theirs. It just can't stay in the account.
      fresh.value += taken - due - used;
    }
    // Cards that outweigh the cash come out of savings.
    if (cash < 0) { need -= cash; cash = 0; }
    if (need > 0) {
      const fromCash = Math.min(cash, need);
      cash -= fromCash;
      const regular = take(need - fromCash, false);
      const rate = (plan.tax + (earlyWithdrawal(age) ? EARLY_WITHDRAWAL_TAX : 0)) / 100;
      const pretax = take((need - fromCash - regular) / (1 - rate), true);
      tax += pretax * rate;
      const got = fromCash + regular + pretax * (1 - rate);
      drawn += got;
      need -= got;
    } else if (need < 0) { fresh.value -= need; need = 0; }
    const unmet = need > 0.5 ? need : 0;
    if (unmet && runsOut === null) runsOut = age;
    unpaid += today(unmet);

    cash *= 1 + plan.cashGrowth / 100;
    for (const pool of pools.values()) pool.value *= pool.growth;
    for (const thing of kept.values()) thing.value *= thing.growth;

    let saved = 0;
    if (!retired) {
      const regular = saving * 12 * (1 + plan.raises / 100) ** at;
      const freed = plan.savePaidOffLoans ? owing.reduce((sum, { debt, path }) => sum + (path.clear !== null && path.clear <= year ? (debt.payment ?? path.paid[0] / 12) * 12 : 0), 0) : 0;
      // Selling something that brings in money leaves less to put away.
      saved = Math.max(0, regular + freed - gone);
      freshPretax.value += saved * pretaxShare;
      fresh.value += saved * (1 - pretaxShare) + (socialSecurity - socialSecurityTax);
    }
    points.push({
      year, age, retired, savings: today(savings), living: retired ? today(living) : 0, loans: retired ? today(loanPayments) : 0, oneTime: today(oneTime),
      socialSecurity: retired ? today(socialSecurity + collected) : 0, otherIncome: retired ? today(lasting - collected) + plan.otherIncome : 0, fromSavings: today(drawn), tax: today(tax), saved: today(saved), unmet: today(unmet),
    });
  }
  const left = Math.max(0, cash + total(false) + total(true)) / (1 + plan.inflation / 100) ** years;
  return { points, runsOut, margin: left - unpaid, claimAge: claims };
}
