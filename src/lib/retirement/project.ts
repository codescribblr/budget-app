import { budgetSaving, budgetSpending, payoff, type Holding, type RetirementFacts } from "./facts";
import { fromToday, inToday, typed, type LifeEvent, type RetirementPlan } from "./plan";
import { claimingShare, earlyWithdrawal, EARLY_HEALTH_TAX, EARLY_WITHDRAWAL_TAX, estimateSocialSecurity, healthPremium, LATEST_CLAIM, MEDICARE_AGE, REDUCED_SOCIAL_SECURITY, requiredWithdrawal, TAXABLE_SOCIAL_SECURITY } from "./rules";
import { saleTerms, sell, type Sale } from "./sale";

/** What they'd own at one moment. */
export interface Owned {
  /** Cash and investments they could spend at any time. */
  spendable: number;
  /** Retirement and health savings accounts, before the tax on taking money out. */
  retirement: number;
  /** Property and belongings, after the loans on them. Only money once it's sold. */
  property: number;
  /** Accounts that don't count toward living costs. */
  leftOut: number;
  /** Everything else that's owed. */
  debts: number;
  netWorth: number;
}
/** What a year takes. */
export interface Costs { living: number; property: number; loans: number; health: number; oneTime: number; tax: number; penalty: number; total: number }
/** Where that comes from. It adds up to the costs, or to more when steady income is more than enough. */
export interface Sources { pay: number; steady: number; socialSecurity: number; spendable: number; retirement: number; /** What nothing was left to pay for. */ unmet: number }
/** One year, in today's dollars. */
export interface YearPoint {
  year: number;
  age: number;
  retired: boolean;
  /** After anything sold or received that year, and before its costs. */
  own: Owned;
  costs: Costs;
  from: Sources;
  saved: number;
  sales: Sale[];
  /** A spending change that doesn't count yet, and the living costs a year it would leave. */
  held?: { event: LifeEvent; living: number };
}
export interface Projection {
  /** Before anything happens. */
  today: Owned;
  points: YearPoint[];
  /** The first age in retirement when the money doesn't cover the year, or null when it always does. */
  runsOut: number | null;
  /** Left at the end to live on, less anything that went unpaid. It keeps moving after the money is gone, so two bad plans can be compared. */
  margin: number;
  /** When Social Security starts. Somebody still working waits, up to 70. */
  claimAge: number;
}

type Kind = Exclude<Holding["kind"], "thing">;
interface Pool { value: number; grows: number; kind: Kind }

export const currentAge = ({ year, birthYear }: RetirementFacts) => year - birthYear;
/** Social Security that's already part of the budget's income, so it isn't estimated again. */
export const isCollecting = (facts: RetirementFacts) => facts.lasting.some(({ socialSecurity }) => socialSecurity);
/** A year of Social Security at full retirement age, in today's dollars, before any cut. */
export const fullSocialSecurity = (facts: RetirementFacts, plan: RetirementPlan) =>
  isCollecting(facts) ? 0 : plan.socialSecurityAmount ?? estimateSocialSecurity(facts.workGross, plan.retirementAge);
export const claimAge = (plan: RetirementPlan) => Math.min(LATEST_CLAIM, Math.max(plan.socialSecurityAge, plan.retirementAge));
/** Money to live on. Property isn't until it's sold, and neither is anything left out. */
export const counts = ({ id, kind, aside }: Holding, { excluded, included }: RetirementPlan) => kind !== "thing" && !excluded.includes(id) && (aside === null || included.includes(id));
/** The most anything grows. Somebody who expects more of everything than the limit still gets what they asked for. */
export const mostGrowth = ({ growth, growthLimit }: RetirementPlan) => Math.max(growth, growthLimit);
/** Health insurance a month once there's no job to cover it, in today's dollars. */
export const healthInsurance = (age: number, { healthInsurance: theirs, people }: RetirementPlan) => (age < MEDICARE_AGE && theirs !== null ? theirs : healthPremium(age) * people);

/** How much of a Social Security benefit counts in a year. */
export const shareIn = (level: RetirementPlan["socialSecurity"], year: number) =>
  level === "none" ? 0 : level === "half" ? 0.5 : level === "reduced" && year >= REDUCED_SOCIAL_SECURITY.from ? REDUCED_SOCIAL_SECURITY.share / 100 : 1;
const add = <Item>(items: Iterable<Item>, of: (item: Item) => number) => { let sum = 0; for (const item of items) sum += of(item); return sum; };

/** What running each rental costs a month. What they said for one goes first, and the rest share what's left by their value. */
export function rentalCosts({ holdings, rentalCosts: all }: RetirementFacts, { events }: RetirementPlan): Map<number, number> {
  const said = new Map(events.flatMap(({ type, assetId, costs }) => (type === "liquidation" && assetId !== undefined && costs !== undefined ? [[assetId, costs] as const] : [])));
  const rentals = holdings.filter(({ costs }) => costs > 0), rest = rentals.filter(({ id }) => !said.has(id)), worth = add(rest, ({ value }) => value);
  const left = Math.max(0, all - add(rentals, ({ id }) => said.get(id) ?? 0));
  return new Map(rentals.map(({ id, value }) => [id, said.get(id) ?? (worth > 0 ? (left * value) / worth : 0)]));
}

/** What a budget has in it besides living costs, in the year given and today's dollars. Health insurance isn't in there, since a paycheck covers it. */
export function besidesLiving(facts: RetirementFacts, plan: RetirementPlan, year: number) {
  const costs = project(facts, plan).points[year - facts.year]?.costs;
  return costs ? costs.property + costs.loans : 0;
}
/** A change in living costs, as an event classic can read too: it wants everything they'd spend that year, in that year's dollars. */
export function spendingChange(facts: RetirementFacts, plan: RetirementPlan, living: number, year: number): Pick<LifeEvent, "amount" | "today" | "todayOf"> {
  const amount = fromToday(living * 12 + besidesLiving(facts, plan, year), year, plan, facts.year);
  return { amount, today: living, todayOf: amount };
}
/**
 * Classic asks for a whole year's spending, and it used to look at one budget at a time. Next to every budget, or in the dollars of a
 * far-off year, that can leave next to nothing to live on. Below this share of what they'd live on without it, it waits until they say it's right.
 */
const PLAUSIBLE = 0.75;
/** How a plan says a change like that is right. A new amount asks again. */
export const confirmed = ({ id, amount }: LifeEvent) => `spending-drop:${id}:${amount}`;
/** The living costs a month that a change leaves, whichever page saved it. */
export const livingAfter = (facts: RetirementFacts, plan: RetirementPlan, change: LifeEvent) =>
  typed(change) ?? Math.max(0, inToday(change, plan, facts.year) - besidesLiving(facts, plan, change.year)) / 12;

/** Walks through every year from this one. `shift` moves every growth rate but cash, in points a year. */
export function project(facts: RetirementFacts, plan: RetirementPlan, shift = 0): Projection {
  return runProjection(facts, plan, shift, true);
}

/** Trying many possible ages or changes only needs the first shortfall, never the chart or later years. */
export function runsOutAt(facts: RetirementFacts, plan: RetirementPlan, shift = 0): number | null {
  return runProjection(facts, plan, shift, false);
}

function runProjection(facts: RetirementFacts, plan: RetirementPlan, shift: number, details: true): Projection;
function runProjection(facts: RetirementFacts, plan: RetirementPlan, shift: number, details: false): number | null;
function runProjection(facts: RetirementFacts, plan: RetirementPlan, shift: number, details: boolean): Projection | number | null {
  const start = currentAge(facts), years = Math.max(1, plan.throughAge - start + 1), retires = facts.birthYear + plan.retirementAge;
  const most = mostGrowth(plan), rate = (growth: number | null) => Math.max(-100, Math.min(growth ?? plan.growth, most) + shift) / 100;
  // What investments earn is taxed each year, unless they're in an account where it isn't.
  const grows = (growth: number | null, kind: Holding["kind"], taxFree = false) => 1 + rate(growth) * (kind === "regular" && !taxFree && rate(growth) > 0 ? 1 - plan.gainsTax / 100 : 1);

  let cash = Math.max(0, facts.cash - facts.cards), owed = Math.max(0, facts.cards - facts.cash);
  const pools = new Map<number, Pool>(), apart = new Map<number, { value: number; grows: number; leftOut: boolean }>();
  for (const holding of facts.holdings) {
    const { id, value, growth, kind, taxFree } = holding;
    if (kind !== "thing" && counts(holding, plan)) pools.set(id, { value, grows: grows(growth, kind, taxFree), kind });
    else apart.set(id, { value, grows: grows(growth, kind, taxFree), leftOut: kind !== "thing" || plan.excluded.includes(id) });
  }
  const fresh: Record<Kind, Pool> = { regular: { value: 0, grows: grows(null, "regular"), kind: "regular" }, pretax: { value: 0, grows: grows(null, "pretax"), kind: "pretax" }, health: { value: 0, grows: grows(null, "health"), kind: "health" } };
  const money = [...pools.values(), ...Object.values(fresh)];
  const total = (kind: Kind) => add(money, (pool) => (pool.kind === kind ? pool.value : 0));
  const take = (kind: Kind, amount: number) => {
    const have = total(kind), part = have > 0 ? Math.min(1, Math.max(0, amount) / have) : 0;
    for (const pool of money) if (pool.kind === kind) pool.value *= 1 - part;
    return have * part;
  };

  const loans = facts.debts.map((debt) => ({ debt, path: payoff(debt, facts.year, years) ?? { paid: Array<number>(years).fill(0), owed: Array<number>(years).fill(debt.balance), clear: null } }));
  const sold = new Set<number>(), running = rentalCosts(facts, plan), leavesWork = facts.workPay >= 1;
  const costsOf = (id: number) => running.get(id) ?? plan.events.find(({ type, assetId }) => type === "liquidation" && assetId === id)?.costs ?? 0;
  const active = () => loans.filter(({ debt }) => debt.assetId === null || !sold.has(debt.assetId));

  const saving = plan.saving ?? budgetSaving(facts, plan.leftoverSaved), pretaxShare = saving > 0 ? Math.min(1, facts.paycheckSaving / saving) : 0;
  const benefit = fullSocialSecurity(facts, plan), claims = claimAge(plan), atClaim = claimingShare(facts.birthYear, claims);
  const points: YearPoint[] = [];
  /** Living costs a year, in today's dollars. */
  let living = budgetSpending(facts) * 12, today: Owned | null = null, runsOut: number | null = null, unpaid = 0;

  for (let at = 0; at < years; at++) {
    const year = facts.year + at, age = start + at, retired = year >= retires, prices = (1 + plan.inflation / 100) ** at;
    const real = (amount: number) => amount / prices;
    const events = plan.events.filter((event) => event.year === year), amounts = (type: string) => add(events, (event) => (event.type === type ? typed(event) ?? inToday(event, plan, facts.year) : 0)) * prices;
    const own = (): Owned => {
      let property = 0, leftOut = 0, debts = owed;
      const against = new Map<number, number>();
      for (const { debt, path } of active()) {
        if (debt.assetId !== null && apart.has(debt.assetId)) against.set(debt.assetId, (against.get(debt.assetId) ?? 0) + path.owed[at]);
        else debts += path.owed[at];
      }
      for (const [id, thing] of apart) {
        const worth = thing.value - (against.get(id) ?? 0);
        if (worth < 0) debts -= worth;
        else if (thing.leftOut) leftOut += worth;
        else property += worth;
      }
      const spendable = cash + total("regular"), retirement = total("pretax") + total("health");
      return { spendable: real(spendable), retirement: real(retirement), property: real(property), leftOut: real(leftOut), debts: real(debts), netWorth: real(spendable + retirement + property + leftOut - debts) };
    };
    if (details) today ??= own();

    // Spending they set starts when work stops.
    if (retired && plan.spending !== null && (at === 0 || year - 1 < retires)) living = plan.spending * 12;
    const sales: Sale[] = [];
    let oneTime = amounts("one_time_expense");
    for (const event of events) {
      const holding = event.type === "liquidation" ? facts.holdings.find(({ id }) => id === event.assetId) : undefined;
      if (!holding || sold.has(holding.id)) continue;
      const from = (pools.get(holding.id) ?? apart.get(holding.id))!, loan = add(active(), ({ debt, path }) => (debt.assetId === holding.id ? path.owed[at] : 0));
      sold.add(holding.id);
      // Selling inside a retirement account is a move, not a withdrawal.
      if (holding.kind === "pretax" || holding.kind === "health") fresh[holding.kind].value += from.value;
      else {
        const sale = sell(holding, saleTerms(holding, event, facts.year), from.value, loan, year, plan);
        fresh.regular.value += Math.max(0, sale.kept);
        oneTime += Math.max(0, -sale.kept);
        if (details) sales.push({ ...sale, price: real(sale.price), fees: real(sale.fees), loan: real(sale.loan), tax: real(sale.tax), kept: real(sale.kept) });
      }
      from.value = 0;
      if (!running.has(holding.id)) living = Math.max(0, living - (event.costs ?? 0) * 12);
    }
    fresh.regular.value += amounts("windfall");
    const owns = details ? own() : null;

    const owing = active(), loanPayments = add(owing, ({ path }) => path.paid[at]);
    const rentals = [...running].some(([id]) => !sold.has(id)) ? Math.max(0, facts.rentalCosts - add(running, ([id, costs]) => (sold.has(id) ? costs : 0))) : 0;
    const property = (rentals + add(owing, ({ debt }) => debt.escrow)) * 12 * prices;
    const health = retired && (leavesWork || (age < MEDICARE_AGE && plan.healthInsurance !== null)) ? healthInsurance(age, plan) * 12 * prices : 0;
    const change = events.filter(({ type }) => type === "expense_change" && (plan.spending === null || year > retires)).at(-1), monthly = change && typed(change);
    let held: YearPoint["held"];
    if (change) {
      // A change from classic is for everything in the budget, so what's already counted comes out of it.
      const then = monthly != null ? monthly * 12 : Math.max(0, inToday(change, plan, facts.year) - real(loanPayments + property));
      if (monthly == null && then < living * PLAUSIBLE && !plan.settled.includes(confirmed(change))) held = { event: change, living: then };
      else living = then;
    }

    const income = (benefits: boolean) => add(facts.lasting, ({ monthly, assetId, socialSecurity }) => (socialSecurity === benefits && (assetId === null || !sold.has(assetId)) ? monthly * 12 : 0)) * prices;
    // A cut would reach people who already collect. The other levels are about a benefit that's still to come.
    const collected = income(true) * (plan.socialSecurity === "reduced" ? shareIn("reduced", year) : 1);
    const coming = age >= claims ? benefit * atClaim * shareIn(plan.socialSecurity, year) * prices : 0, benefitTax = (coming * TAXABLE_SOCIAL_SECURITY * plan.tax) / 100;
    const steady = income(false) + (retired ? plan.otherIncome * prices : 0), bills = living * prices + property + loanPayments + health;

    let tax = retired ? benefitTax : 0, penalty = 0, fromSpendable = 0, fromRetirement = 0;
    const before = owed;
    oneTime += retired ? owed : 0;
    // While they work, pay covers the year and savings cover the rest.
    let need = retired ? bills + oneTime + tax - steady - collected - coming : oneTime + owed;
    owed = 0;

    const required = requiredWithdrawal(total("pretax"), age, facts.birthYear);
    if (required > 0) {
      const taken = take("pretax", required), due = (taken * plan.tax) / 100, used = Math.min(Math.max(0, need), taken - due);
      tax += due;
      need -= used;
      fromRetirement += used + due;
      // What isn't spent is still theirs. It just can't stay in the account.
      fresh.regular.value += taken - due - used;
    }
    if (need > 0) {
      // Health savings are tax-free for Medicare, so that comes first.
      if (retired && age >= MEDICARE_AGE) { const paid = take("health", Math.min(need, health)); need -= paid; fromRetirement += paid; }
      const fromCash = Math.min(cash, need);
      cash -= fromCash;
      const regular = take("regular", need - fromCash);
      fromSpendable = fromCash + regular;
      need -= fromSpendable;
      if (retired) for (const [kind, early] of [["pretax", earlyWithdrawal(age) ? EARLY_WITHDRAWAL_TAX : 0], ["health", age < MEDICARE_AGE ? EARLY_HEALTH_TAX : 0]] as const) {
        const keeps = 1 - (plan.tax + early) / 100, taken = take(kind, need / keeps);
        tax += (taken * plan.tax) / 100;
        penalty += (taken * early) / 100;
        need -= taken * keeps;
        fromRetirement += taken;
      }
    } else { fresh.regular.value -= need; need = 0; }
    const extra = retired ? Math.max(0, steady + collected + coming - bills - oneTime - benefitTax) : 0;
    // Somebody with a job who comes up short borrows, and pays it back from what they'd save. Without one, the money has run out.
    if (!retired) owed = need;
    const unmet = retired ? (need > 0.5 ? need : 0) : Math.max(0, need - before);
    if (retired && unmet && runsOut === null) {
      if (!details) return age;
      runsOut = age;
    }
    unpaid += retired ? real(unmet) : 0;

    cash *= 1 + plan.cashGrowth / 100;
    for (const pool of money) pool.value *= pool.grows;
    for (const thing of apart.values()) thing.value *= thing.grows;

    let saved = extra;
    if (!retired) {
      const freed = plan.savePaidOffLoans ? add(owing, ({ debt, path }) => (path.clear !== null && path.clear <= year ? (debt.payment !== null ? debt.payment - debt.escrow : path.paid[0] / 12) * 12 : 0)) : 0;
      // Selling a rental that more than pays for itself leaves less to put away.
      const lost = add(sold, (id) => Math.max(0, (add(facts.lasting, ({ assetId, monthly }) => (assetId === id ? monthly : 0)) - costsOf(id)) * 12 * prices
        - add(loans, ({ debt, path }) => (debt.assetId === id ? path.paid[at] + debt.escrow * 12 * prices : 0))));
      const raised = saving * 12 * (1 + plan.raises / 100) ** at;
      saved = Math.max(0, raised + freed - lost);
      // What comes out of a paycheck carries on, so the rest shrinks first.
      const fromPay = Math.min(saved, raised * pretaxShare), rest = saved - fromPay + coming - benefitTax, back = Math.min(owed, rest);
      fresh.pretax.value += fromPay;
      owed -= back;
      fresh.regular.value += rest - back;
    }

    if (!owns) continue;
    const costs = { living: real(living * prices), property: real(property), loans: real(loanPayments), health: real(health), oneTime: real(oneTime), tax: real(tax), penalty: real(penalty) };
    const fixed = real(steady + collected);
    points.push({
      year, age, retired, own: owns, saved: real(saved), sales, ...(held ? { held } : {}),
      costs: { ...costs, total: add(Object.values(costs), (amount) => amount) },
      from: {
        pay: retired ? 0 : Math.max(0, real(bills) - fixed), steady: retired ? real(steady) : Math.min(real(bills), fixed), socialSecurity: retired ? real(collected + coming) : 0,
        // Paying off what was already owed isn't part of a working year's costs.
        spendable: real(retired ? fromSpendable : Math.min(fromSpendable, oneTime)), retirement: real(fromRetirement), unmet: real(unmet),
      },
    });
  }
  if (!details) return null;
  const left = (cash + total("regular") + total("pretax") + total("health") - owed) / (1 + plan.inflation / 100) ** years;
  return { today: today!, points, runsOut, margin: left - unpaid, claimAge: claims };
}
