import { budgetSaving, budgetSpending, leftOver, payoff, type Holding, type PropertyUse, type RetirementFacts } from "./facts";
import { inToday, type LifeEvent, type RetirementPlan } from "./plan";
import { confirmed, counts, currentAge, fullSocialSecurity, healthInsurance, isCollecting, mostGrowth, project, type Owned, type Projection, type Sources, type YearPoint } from "./project";
import { earlyWithdrawal, LATEST_CLAIM, MEDICARE_AGE } from "./rules";
import { saleTerms, type Sale } from "./sale";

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

const sells = (plan: RetirementPlan, facts: RetirementFacts, id: number) => plan.events.some(({ type, assetId, year }) => type === "liquidation" && assetId === id && year >= facts.year);
/** Property nobody plans to sell: rentals and other places first, and the home last, since they'd need another one. */
function unsold(facts: RetirementFacts, plan: RetirementPlan) {
  return facts.holdings.filter(({ id, use, value }) => use && value > 0 && !plan.excluded.includes(id) && !sells(plan, facts, id))
    .sort((a, b) => Number(a.use === "home") - Number(b.use === "home") || b.value - a.value);
}
const saleOf = (id: number, year: number): LifeEvent => ({ id: `event-sale-${id}`, type: "liquidation", year, assetId: id });

export interface SalesToLast { sales: { id: number; name: string; age: number; home: boolean }[]; events: LifeEvent[]; runsOut: number | null }
/** What they could sell, each at the age the money would otherwise run out. Null when nothing they own would help. */
export function salesToLast(facts: RetirementFacts, plan: RetirementPlan, shift = 0): SalesToLast | null {
  const found: SalesToLast = { sales: [], events: plan.events, runsOut: project(facts, plan, shift).runsOut };
  for (const { id, name, use } of unsold(facts, plan)) {
    if (found.runsOut === null) break;
    const age = found.runsOut, events = [...found.events, saleOf(id, facts.birthYear + age)], { runsOut } = project(facts, { ...plan, events }, shift);
    if (runsOut !== null && runsOut <= age) continue;
    found.sales.push({ id, name, age, home: use === "home" });
    Object.assign(found, { events, runsOut });
  }
  return found.sales.length ? found : null;
}

/** The smallest amount, to the next $10 a month, that makes the money last. Null when nothing up to `most` does. */
function smallest(most: number, lasts: (amount: number) => boolean) {
  let low = 0, high = Math.floor(most / 10);
  if (high < 1 || !lasts(high * 10)) return null;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (lasts(middle * 10)) high = middle; else low = middle;
  }
  return high * 10;
}
/** Ways to make the picked age last, each on its own. `shift` picks the case to solve for. */
export function waysToClose(facts: RetirementFacts, plan: RetirementPlan, shift = 0) {
  const lasts = (change: Partial<RetirementPlan>) => project(facts, { ...plan, ...change }, shift).runsOut === null;
  const spending = plan.spending ?? budgetSpending(facts), saving = plan.saving ?? budgetSaving(facts, plan.leftoverSaved);
  const retired = isRetired(facts, plan);
  return {
    later: retired ? null : earliestAge(facts, plan, shift),
    // Nobody can put away another half of their pay, or plan on living on less than half of what they spend.
    save: retired ? null : smallest(facts.workPay >= 1 ? facts.workPay / 2 : 2_000, (amount) => lasts({ saving: saving + amount })),
    spend: smallest(Math.floor(spending / 20) * 10, (amount) => lasts({ spending: Math.max(0, spending - amount) })),
    sell: salesToLast(facts, plan, shift),
  };
}

export type LeverId = "save" | "leftover" | "spend" | "later" | "claim" | "sell" | "loan" | "benefit-cut" | "prices" | "longer";
export interface Lever {
  id: LeverId;
  /** A number the wording needs: dollars a month, years, an age, or what a sale would leave them with. */
  amount: number;
  name?: string;
  use?: PropertyUse;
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
const helps = (effect: Effect) => (effect.kind === "left" ? effect.amount : effect.years);
const size = (effect: Effect) => Math.abs(helps(effect));

/** What would change the answer most on these numbers, biggest first. Each is measured on its own, against this plan. */
export function levers(facts: RetirementFacts, plan: RetirementPlan, { expected, earliest }: Pick<Outlook, "expected" | "earliest">): Lever[] {
  const retired = isRetired(facts, plan), retires = facts.birthYear + plan.retirementAge;
  const saving = plan.saving ?? budgetSaving(facts, plan.leftoverSaved), spending = plan.spending ?? budgetSpending(facts);
  const spare = plan.saving === null ? round((Math.max(0, leftOver(facts)) * (100 - plan.leftoverSaved)) / 100, 10) : 0;
  const tries: Omit<Lever, "effect">[] = [];
  const add = (id: LeverId, amount: number, change: Partial<RetirementPlan>, theirs = true, name?: string, use?: PropertyUse) => tries.push({ id, amount, change, theirs, name, use });

  if (!retired) {
    if (spare >= 50) add("leftover", spare, { saving: saving + spare });
    const more = Math.max(100, round(facts.workPay * 0.05, 50));
    add("save", more, { saving: saving + more });
    add("later", 2, { retirementAge: plan.retirementAge + 2 });
    const ending = facts.debts.flatMap((debt) => {
      const clear = payoff(debt, facts.year, Math.max(1, retires - facts.year))?.clear;
      return debt.payment && clear && clear < retires ? [{ payment: debt.payment - debt.escrow, name: debt.name }] : [];
    }).sort((a, b) => b.payment - a.payment);
    if (ending.length && !plan.savePaidOffLoans) add("loan", ending.reduce((sum, { payment }) => sum + payment, 0), { savePaidOffLoans: true }, true, ending.length === 1 ? ending[0].name : undefined);
  }
  const less = round(spending * 0.1, 10);
  if (less >= 10) add("spend", less, { spending: spending - less });
  const benefit = plan.socialSecurity !== "none" && fullSocialSecurity(facts, plan) > 0;
  if (benefit && expected.claimAge < LATEST_CLAIM && currentAge(facts) < expected.claimAge) add("claim", LATEST_CLAIM, { socialSecurityAge: LATEST_CLAIM });
  const property = unsold(facts, plan)[0];
  if (property?.use) {
    const events = [...plan.events, saleOf(property.id, Math.max(retires, facts.year))], sale = project(facts, { ...plan, events }).points.flatMap(({ sales }) => sales).find(({ assetId }) => assetId === property.id);
    if (sale && sale.kept >= 1) add("sell", sale.kept, { events }, true, property.name, property.use);
  }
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
    // Something they could do that makes it worse isn't a suggestion.
    return size(effect) && !(lever.theirs && helps(effect) < 0) ? [{ lever: { ...lever, effect }, left: Math.abs(left) }] : [];
  }).sort((a, b) => weight(b.lever.effect) - weight(a.lever.effect) || size(b.lever.effect) - size(a.lever.effect) || b.left - a.left).map(({ lever }) => lever);
}

export interface Month {
  costs: { living: number; property: number; loans: number; health: number; /** With any early withdrawal penalty. */ tax: number; total: number };
  from: Sources;
  /** Steady income nobody needed that month. */
  extra: number;
}
/** A month of a year, without its one-time costs. Those come out of savings first, so the rest still adds up. */
export function typicalMonth({ costs, from, retired, saved }: YearPoint): Month {
  let lump = costs.oneTime;
  const left = { ...from };
  for (const key of ["spendable", "retirement", "unmet", "steady", "socialSecurity", "pay"] as const) {
    const part = Math.min(left[key], lump);
    lump -= part;
    left[key] = (left[key] - part) / 12;
  }
  const { living, property, loans, health, tax, penalty, total, oneTime } = costs;
  return { costs: { living: living / 12, property: property / 12, loans: loans / 12, health: health / 12, tax: (tax + penalty) / 12, total: (total - oneTime) / 12 }, from: left, extra: retired ? saved / 12 : 0 };
}

/** Where they stand at one point: what they'd own, and what a month would cost. */
export interface Standpoint { id: "today" | "earliest" | "picked"; age: number; own: Owned; month: Month; /** The age it runs out, or null when it lasts. Undefined for today. */ runsOut?: number | null; /** What they plan to sell that year, which is already in what they'd own. */ sold: string[] }
/** Today, then the age they picked and the earliest that lasts, whichever comes first. Just the one for somebody who has already stopped. */
export function standpoints(facts: RetirementFacts, plan: RetirementPlan, { expected, earliest }: Pick<Outlook, "expected" | "earliest">): Standpoint[] {
  const loans = facts.debts.reduce((sum, { payment, escrow }) => sum + (payment ?? 0) - escrow, 0), escrow = facts.debts.reduce((sum, debt) => sum + debt.escrow, 0);
  const living = budgetSpending(facts), property = facts.rentalCosts + escrow, total = living + property + loans, gap = total - facts.takeHome, steady = facts.lasting.reduce((sum, { monthly, socialSecurity }) => sum + (socialSecurity ? 0 : monthly), 0);
  // What's planned and what comes in now, so the first column is the budget they know.
  const today: Standpoint = {
    id: "today", age: currentAge(facts), own: expected.today, sold: [],
    month: {
      costs: { living, property, loans, health: 0, tax: 0, total }, extra: Math.max(0, -gap),
      from: { pay: facts.workPay, steady, socialSecurity: facts.takeHome - facts.workPay - steady, retirement: 0, ...(facts.workPay >= 1 ? { spendable: 0, unmet: Math.max(0, gap) } : { spendable: Math.max(0, gap), unmet: 0 }) },
    },
  };
  const at = (id: "earliest" | "picked", age: number, projection: Projection): Standpoint[] => {
    const point = projection.points.find((one) => one.age === age);
    return point ? [{ id, age, own: point.own, month: typicalMonth(point), runsOut: projection.runsOut, sold: point.sales.map(({ name }) => name) }] : [];
  };
  const first = earliest?.expected ?? null, picked = Math.max(plan.retirementAge, currentAge(facts));
  if (isRetired(facts, plan) && facts.workPay < 1) return at("picked", currentAge(facts), expected);
  return [today, ...[...at("picked", picked, expected), ...(first !== null && first !== picked ? at("earliest", first, project(facts, { ...plan, retirementAge: first })) : [])].sort((a, b) => a.age - b.age)];
}

export type Milestone = { age: number; year: number } & (
  /** Something in their plan. `sale` is what it comes to. */
  | { id: "event"; event: LifeEvent; sale?: Sale }
  | { id: "retire" | "medicare" | "penalty-ends" | "runs-out" | "end" }
  /** Social Security starts, and how much a month. */
  | { id: "benefit"; amount: number }
  /** Cash and investments are used up, or retirement accounts start paying the bills. */
  | { id: "spent" | "accounts"; early: boolean }
  | { id: "loan"; name: string; amount: number }
);
/** Everything that changes the picture from this year on, in order: what they've planned, and what follows from it. */
export function milestones(facts: RetirementFacts, plan: RetirementPlan, { points, runsOut, claimAge }: Projection): Milestone[] {
  const now = currentAge(facts), last = points.at(-1)!, at = (age: number) => ({ age, year: facts.birthYear + age });
  const found: Milestone[] = plan.events.filter(({ year }) => year >= facts.year && year <= last.year)
    .map((event) => ({ id: "event", event, ...at(event.year - facts.birthYear), sale: points[event.year - facts.year].sales.find(({ assetId }) => event.type === "liquidation" && assetId === event.assetId) }));
  const after = points.filter(({ retired }) => retired), first = after[0];
  if (first && first.age > now) found.push({ id: "retire", ...at(first.age) });
  const benefit = after.find(({ age, from }) => age >= claimAge && from.socialSecurity > 0);
  if (benefit && benefit.age >= now && !isCollecting(facts)) found.push({ id: "benefit", amount: benefit.from.socialSecurity / 12, ...at(benefit.age) });
  const using = (from: "spendable" | "retirement") => after.find((point) => point.from[from] > 1);
  // Money that runs low in the same year the accounts take over is one thing to say, not two.
  const spent = after.find((point, index) => point.own.spendable > 1 && point.from.spendable >= point.own.spendable - 1 && (after[index + 1]?.own.spendable ?? 0) < 1);
  const accounts = using("retirement"), early = accounts !== undefined && earlyWithdrawal(accounts.age);
  if (spent && (!accounts || accounts.age >= spent.age)) found.push({ id: "spent", early, ...at(spent.age) });
  else if (accounts) found.push({ id: "accounts", early, ...at(accounts.age) });
  if (early && last.age >= 60) found.push({ id: "penalty-ends", ...at(60) });
  if (first && last.age >= MEDICARE_AGE && now < MEDICARE_AGE && points.some(({ age, costs }) => age === Math.max(MEDICARE_AGE, first.age) && costs.health > 0)) found.push({ id: "medicare", ...at(Math.max(MEDICARE_AGE, first.age)) });
  for (const debt of facts.debts) {
    const clear = payoff(debt, facts.year, points.length)?.clear, gone = plan.events.find(({ type, assetId, year }) => type === "liquidation" && assetId === debt.assetId && year >= facts.year);
    if (clear && clear <= last.year && !(gone && gone.year <= clear)) found.push({ id: "loan", name: debt.name, amount: (debt.payment ?? 0) - debt.escrow, ...at(clear - facts.birthYear) });
  }
  if (runsOut !== null) found.push({ id: "runs-out", ...at(runsOut) });
  found.push({ id: "end", ...at(last.age) });
  const order: Milestone["id"][] = ["event", "retire", "loan", "benefit", "medicare", "penalty-ends", "spent", "accounts", "runs-out", "end"];
  return found.sort((a, b) => a.year - b.year || order.indexOf(a.id) - order.indexOf(b.id));
}

/** Enough of a record to link to it. */
export interface Named { id: number; budgetId: number; name: string }
/** The earliest age as things stand, and what it would be instead. Null when it stays the same. */
export type Moves = { from: number | null; to: number | null } | null;
export type Check =
  | { id: "no-savings" | "no-pay" }
  | { id: "over-budget" | "still-working"; amount: number }
  | { id: "no-growth" | "by-name" | "no-payment"; items: Named[] }
  | { id: "spending"; planned: number; actual: number; months: number; spending: number; moves: Moves }
  /** A change saved in classic that isn't counted, because it would leave far less to live on. `before` and `after` are living costs a month, `total` and `others` a year, all in today's dollars. */
  | { id: "spending-drop"; event: LifeEvent; before: number; after: number; total: number; others: number; /** The earliest age if it did count. */ counting: Outlook["earliest"]; settles: string }
  | { id: "paid"; items: { event: LifeEvent; name: string; paid: number }[]; settles: string }
  | { id: "home-sale"; event: LifeEvent; name: string; settles: string }
  | { id: "left-out"; items: (Named & { value: number; why: NonNullable<Holding["aside"]> })[]; moves: Moves; settles: string }
  | { id: "growth"; items: (Named & { growth: number })[]; limit: number; moves: Moves; settles: string }
  | { id: "insurance"; monthly: number; people: number; settles: string };

/** What's missing or looks off, most important first. Leaves out anything they've said is right. */
export function checks(facts: RetirementFacts, plan: RetirementPlan, spending: { monthly: number; months: number } | null, { expected, earliest }: Pick<Outlook, "expected" | "earliest">): Check[] {
  const found: Check[] = [], retired = isRetired(facts, plan), now = currentAge(facts);
  const named = ({ id, budgetId, name }: Named): Named => ({ id, budgetId, name }), ids = (items: { id: number | string }[]) => items.map(({ id }) => id).join(",");
  const moves = (change: Partial<RetirementPlan>): Moves => {
    if (!earliest) return null;
    const to = earliestAge(facts, { ...plan, ...change });
    return to === earliest.expected ? null : { from: earliest.expected, to };
  };
  const counted = facts.holdings.filter((holding) => holding.value > 0 && counts(holding, plan));

  if (!facts.holdings.some(({ kind, value }) => kind !== "thing" && value > 0)) found.push({ id: "no-savings" });
  if (!retired && facts.workGross <= 0 && plan.socialSecurityAmount === null && plan.socialSecurity !== "none" && !isCollecting(facts)) found.push({ id: "no-pay" });
  if (retired && facts.workPay > 1) found.push({ id: "still-working", amount: facts.workPay });
  const unknown = facts.debts.filter(({ payment, months }) => payment === null && months === null);
  if (unknown.length) found.push({ id: "no-payment", items: unknown.map(named) });

  for (const { held, costs } of expected.points) if (held) {
    const { event, living } = held, settles = confirmed(event), then = { ...plan, settled: [...plan.settled, settles] };
    found.push({
      id: "spending-drop", event, before: costs.living / 12, after: living / 12, total: inToday(event, plan, facts.year), others: costs.property + costs.loans,
      counting: earliest && { expected: earliestAge(facts, then), cautious: earliestAge(facts, then, -MARKET_SWING) }, settles,
    });
  }
  if (spending && plan.spending === null && facts.budget > 0) {
    const planned = facts.budget - facts.goalFunding - facts.rentalPlan, living = Math.max(0, budgetSpending(facts) + spending.monthly - planned);
    if (Math.abs(spending.monthly - planned) > Math.max(100, planned * 0.1)) found.push({ id: "spending", planned, actual: spending.monthly, months: spending.months, spending: living, moves: moves({ spending: living }) });
  }
  const sales = plan.events.flatMap((event) => {
    const holding = event.type === "liquidation" && event.year >= facts.year ? facts.holdings.find(({ id }) => id === event.assetId) : undefined;
    return holding?.use ? [{ event, holding, terms: saleTerms(holding, event, facts.year) }] : [];
  });
  const guessed = sales.filter(({ terms }) => terms.guessed);
  if (guessed.length) found.push({ id: "paid", items: guessed.map(({ event, holding, terms }) => ({ event, name: holding.name, paid: terms.paid! })), settles: `paid:${ids(guessed.map(({ holding }) => holding))}` });
  for (const { event, holding } of sales.filter(({ terms }) => terms.use === "home")) found.push({ id: "home-sale", event, name: holding.name, settles: `home-sale:${holding.id}` });
  const aside = facts.holdings.filter((holding) => holding.value > 0 && holding.aside !== null && !counts(holding, plan) && !plan.excluded.includes(holding.id) && !sells(plan, facts, holding.id));
  if (aside.length) found.push({ id: "left-out", items: aside.map((holding) => ({ ...named(holding), value: holding.value, why: holding.aside! })), moves: moves({ included: [...plan.included, ...aside.map(({ id }) => id)] }), settles: `left-out:${ids(aside)}` });
  const limit = mostGrowth(plan), fast = counted.filter(({ growth }) => growth !== null && growth > limit);
  if (fast.length) found.push({ id: "growth", items: fast.map((holding) => ({ ...named(holding), growth: holding.growth! })), limit, moves: moves({ growthLimit: 15 }), settles: `growth:${limit}` });
  if (!retired && leftOver(facts) < -1 && facts.takeHome > 0) found.push({ id: "over-budget", amount: -leftOver(facts) });
  const flat = counted.filter(({ growth }) => growth === null);
  if (flat.length) found.push({ id: "no-growth", items: flat.map(named) });
  const byName = counted.filter((holding) => holding.byName);
  if (byName.length) found.push({ id: "by-name", items: byName.map(named) });
  if (facts.workPay >= 1 && plan.healthInsurance === null && Math.max(now, plan.retirementAge) < MEDICARE_AGE) found.push({ id: "insurance", monthly: healthInsurance(Math.max(now, plan.retirementAge), plan), people: plan.people, settles: "insurance" });
  return found.filter((check) => !("settles" in check) || !plan.settled.includes(check.settles));
}
