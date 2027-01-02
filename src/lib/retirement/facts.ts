import { addUpBudgets, type ForecastBudget } from "../forecast-budgets";
import { calculateStreamMonthlyNet, calculateStreamPreTaxDeductions } from "../income-calculations";
import type { Goal, IncomeStream, NonCashAsset } from "../types";

/** What the retirement page needs from one budget, on top of what classic's forecast uses. */
export interface RetirementBudget extends ForecastBudget {
  categories: (ForecastBudget["categories"][number] & { is_goal?: boolean | null })[];
  goals: Pick<Goal, "purpose" | "monthly_contribution" | "status">[];
}

export type PropertyUse = "home" | "rental" | "other";
export interface Holding {
  id: number;
  budgetId: number;
  name: string;
  value: number;
  /** Null when nobody set one. */
  growth: number | null;
  /** pretax is taxed when it comes out. health is a health savings account. A thing is only money once it's sold. */
  kind: "regular" | "pretax" | "health" | "thing";
  /** It wasn't marked as pre-tax, but its name says so. */
  byName: boolean;
  /** What it earns isn't taxed, as in a Roth account. */
  taxFree: boolean;
  /** Why it's left out until they say otherwise: it's marked as hard to turn into cash, or its name says it's for somebody else. */
  aside: "locked" | "others" | null;
  /** Null for anything that isn't property. */
  use: PropertyUse | null;
  /** What it adds a month to a budget that's only for rentals. It stops when this is sold. */
  costs: number;
  /** The most that was ever borrowed on it, which hints at what it cost. */
  borrowed: number;
}
export interface Debt {
  id: number;
  budgetId: number;
  name: string;
  balance: number;
  rate: number;
  /** A month, as recorded. Null when nobody did. */
  payment: number | null;
  /** Months until it's due to be paid off, when that's recorded and still ahead. */
  months: number | null;
  /** The part of a home loan's payment that looks like property taxes and insurance. It carries on after the loan. */
  escrow: number;
  assetId: number | null;
}
/** Income that carries on after work stops: a pension, or rent from a property until it's sold. */
export interface LastingIncome { name: string; monthly: number; assetId: number | null; socialSecurity: boolean }

export interface RetirementFacts {
  year: number;
  birthYear: number;
  cash: number;
  cards: number;
  holdings: Holding[];
  debts: Debt[];
  lasting: LastingIncome[];
  /** Take-home a month from work. */
  workPay: number;
  /** Before taxes, a year, from work. */
  workGross: number;
  /** All money in a month, work or not. */
  takeHome: number;
  /** Everything planned a month, with goals and loan payments. */
  budget: number;
  /** Of that, what goes to goals. */
  goalFunding: number;
  /** Of that, what running rentals costs, without their loan payments. */
  rentalCosts: number;
  /** Of that, everything in budgets that are only for rentals, with their loan payments. */
  rentalPlan: number;
  /** Saved for retirement a month, from each place. */
  paycheckSaving: number;
  goalSaving: number;
}

const PRETAX = /\b(401\s*\(?k\)?|403\s*\(?b\)?|457\s*\(?b?\)?|tsp|thrift savings|(traditional|rollover|sep|simple)\s+ira)(?![a-z0-9])/i;
const ROTH = /\broth\b/i;
const HEALTH = /\bhsa\b|\bhealth savings\b/i;
const FOR_OTHERS = /\b(kids?|child|children|college|529|custodial|ut[mg]a|coverdell)\b/i;
const SAVES_FOR_RETIREMENT = /\b(401\s*\(?k|403\s*\(?b|457|tsp|thrift savings|ira|roth|pension|retirement)(?![a-z0-9])/i;
const LASTS = /\b(pension|annuity|social security|ssdi|ssa|disability|retirement|rmd)\b/i;
const SOCIAL_SECURITY = /\b(social security|ssa)\b/i;
/** Worth something only to a buyer, whatever the record says about turning it into cash. */
const SOLD_FIRST: readonly NonCashAsset["asset_type"][] = ["real_estate", "vehicle", "art", "collectibles"];

const amount = (value: unknown) => Number(value) || 0;
const add = <Item>(items: Item[], of: (item: Item) => number) => items.reduce((sum, item) => sum + of(item), 0);

/** A fixed monthly payment that clears a balance over this many months. */
function paymentFor({ balance, rate }: Pick<Debt, "balance" | "rate">, months: number) {
  const monthly = rate / 1200;
  return monthly ? (balance * monthly) / (1 - (1 + monthly) ** -months) : balance / months;
}

const counted = (streams: IncomeStream[]) => streams.filter(({ include_in_budget }) => include_in_budget);
const property = (assets: NonCashAsset[]) => assets.filter(({ asset_type, current_value }) => asset_type === "real_estate" && amount(current_value) > 0);
/** What a budget plans each month, apart from goals. */
const planned = ({ categories }: RetirementBudget) => add(categories.filter(({ is_system, is_buffer, is_goal }) => !is_system && !is_buffer && !is_goal), ({ monthly_amount }) => amount(monthly_amount));

function readDebts({ id, loans, assets }: RetirementBudget, year: number, month: number): Debt[] {
  const homes = new Set(assets.filter(({ asset_type }) => asset_type === "real_estate").map((asset) => asset.id));
  return loans.filter((loan) => loan.include_in_net_worth === true && amount(loan.balance) > 0).map((loan) => {
    const debt = { balance: amount(loan.balance), rate: amount(loan.interest_rate) }, payment = amount(loan.minimum_payment) || null;
    const left = loan.maturity_date ? (Number(loan.maturity_date.slice(0, 4)) - year) * 12 + Number(loan.maturity_date.slice(5, 7)) - month + 1 : 0;
    const months = left > 0 ? left : null, assetId = loan.linked_non_cash_asset_id ?? null;
    const onHome = (assetId !== null && homes.has(assetId)) || /\bmortgage\b/i.test(loan.name);
    const extra = payment && months && onHome ? payment - paymentFor(debt, months) : 0;
    // A few dollars is only rounding.
    return { id: loan.id, budgetId: id, name: loan.name, ...debt, payment, months, escrow: payment && extra > payment * 0.03 ? extra : 0, assetId };
  });
}

/** A budget whose only income comes from property is for running that property, not for living. */
export function onlyForRentals({ incomeStreams, assets }: RetirementBudget) {
  const income = counted(incomeStreams);
  return income.length > 0 && property(assets).length > 0 && income.every(({ linked_non_cash_asset_id }) => linked_non_cash_asset_id != null);
}

function readHoldings({ id: budgetId, assets, loans }: RetirementBudget, rented: Set<number>, home: number | undefined, rentals: number): Holding[] {
  const worth = add(property(assets), ({ current_value }) => amount(current_value));
  return assets.map((asset) => {
    const invested = asset.asset_type === "investment" || asset.asset_type === "cryptocurrency", value = amount(asset.current_value);
    const byName = invested && !asset.is_rmd_qualified && PRETAX.test(asset.name) && !ROTH.test(asset.name);
    const kind = SOLD_FIRST.includes(asset.asset_type) ? "thing" : asset.is_rmd_qualified || byName ? "pretax" : invested && HEALTH.test(asset.name) ? "health" : invested || asset.is_liquid ? "regular" : "thing";
    const growth = amount(asset.estimated_return_percentage), isProperty = asset.asset_type === "real_estate";
    return {
      id: asset.id, budgetId, name: asset.name, value, kind, byName, taxFree: ROTH.test(asset.name),
      // New assets start at 0%, so an investment that says 0 is one nobody set.
      growth: invested && growth === 0 ? null : growth,
      aside: kind === "thing" ? null : FOR_OTHERS.test(asset.name) ? "others" : kind === "regular" && asset.is_liquid === false ? "locked" : null,
      use: !isProperty ? null : rentals > 0 || rented.has(asset.id) ? "rental" : asset.id === home ? "home" : "other",
      costs: isProperty && worth > 0 ? (rentals * value) / worth : 0,
      borrowed: Math.max(0, ...loans.filter(({ linked_non_cash_asset_id }) => linked_non_cash_asset_id === asset.id).map(({ starting_balance, balance }) => Math.max(amount(starting_balance), amount(balance)))),
    };
  });
}

/** One picture of every budget that counts. */
export function retirementFacts(budgets: RetirementBudget[], birthYear: number, year: number, month = 1): RetirementFacts {
  const all = addUpBudgets(budgets), streams = counted(all.incomeStreams);
  const goesOn = (stream: IncomeStream) => stream.linked_non_cash_asset_id != null || LASTS.test(stream.name);
  const lasting = streams.filter(goesOn).map((stream): LastingIncome => ({
    name: stream.name, monthly: calculateStreamMonthlyNet(stream), assetId: stream.linked_non_cash_asset_id ?? null, socialSecurity: SOCIAL_SECURITY.test(stream.name),
  }));
  const rented = new Set(streams.flatMap(({ linked_non_cash_asset_id: id }) => (id == null ? [] : [id])));
  const read = budgets.map((budget) => {
    const debts = readDebts(budget, year, month);
    return { budget, debts, rentals: onlyForRentals(budget) ? Math.max(0, planned(budget) - add(debts, ({ payment }) => payment ?? 0)) : 0 };
  });
  // The most valuable place nobody rents is most likely where they live.
  const home = read.filter(({ rentals }) => !rentals).flatMap(({ budget }) => property(budget.assets)).filter(({ id }) => !rented.has(id)).sort((a, b) => amount(b.current_value) - amount(a.current_value))[0]?.id;
  return {
    year, birthYear,
    cash: add(all.accounts.filter(({ include_in_totals }) => include_in_totals === true), ({ balance }) => amount(balance)),
    cards: add(all.creditCards, ({ current_balance }) => amount(current_balance)),
    holdings: read.flatMap(({ budget, rentals }) => readHoldings(budget, rented, home, rentals)),
    debts: read.flatMap(({ debts }) => debts),
    lasting,
    workPay: all.monthlyNetIncome - add(lasting, ({ monthly }) => monthly),
    workGross: Math.max(0, all.annualIncome - add(streams.filter(goesOn), ({ annual_income }) => amount(annual_income))),
    takeHome: all.monthlyNetIncome,
    budget: all.monthlyBudget,
    goalFunding: all.monthlyBudget - add(budgets, planned),
    rentalCosts: add(read, ({ rentals }) => rentals),
    rentalPlan: add(budgets.filter(onlyForRentals), planned),
    // Every paycheck saves, even the two a year that a budget can leave out.
    paycheckSaving: add(streams.filter((stream) => !goesOn(stream)), (stream) => calculateStreamPreTaxDeductions(
      (stream.pre_tax_deduction_items ?? []).filter(({ name }) => SAVES_FOR_RETIREMENT.test(name)), stream.annual_income, stream.pay_frequency, true,
    )),
    goalSaving: add(budgets.flatMap(({ goals }) => goals).filter(({ status, purpose }) => (status === "active" || status === "overdue") && purpose === "retirement"), ({ monthly_contribution }) => amount(monthly_contribution)),
  };
}

export interface Payoff { /** Paid each year, from this one, without property taxes or insurance. */ paid: number[]; /** Owed at the start of each year. */ owed: number[]; /** The first year without payments, or null if it never ends. */ clear: number | null }

/** How a loan winds down. A recorded payoff date wins, since a mortgage payment often has taxes and insurance in it. */
export function payoff(debt: Debt, year: number, years: number): Payoff | null {
  const toLoan = debt.months ? paymentFor(debt, debt.months) : debt.payment;
  if (toLoan === null) return null;
  const monthly = debt.months && debt.payment ? debt.payment - debt.escrow : toLoan;
  const paid: number[] = [], owed: number[] = [];
  let balance = debt.balance, clear: number | null = null;
  for (let at = 0; at < years; at++) {
    owed.push(balance);
    let spent = 0;
    for (let month = 0; month < 12 && balance > 0.005; month++) {
      const due = balance * (1 + debt.rate / 1200);
      // With a payoff date, every payment is the same. Without one, the last is only what's left.
      spent += debt.months ? monthly : Math.min(monthly, due);
      balance = Math.max(0, due - toLoan);
    }
    if (balance <= 0.005) balance = 0;
    if (balance === 0 && clear === null) clear = year + at + 1;
    paid.push(spent);
  }
  return { paid, owed, clear };
}

/** Loan payments a month today, with any taxes and insurance in them. */
export const loanPayments = ({ debts }: RetirementFacts) => add(debts, (debt) => debt.payment ?? (debt.months ? paymentFor(debt, debt.months) : 0));

/** Living costs a month, from the budget. Goals stop, and loans and rentals are added for as long as they last. */
export const budgetSpending = (facts: RetirementFacts) => Math.max(0, facts.budget - facts.goalFunding - loanPayments(facts) - facts.rentalCosts);

/** What the budget doesn't give a job each month. Negative when more is planned than comes in. */
export const leftOver = (facts: RetirementFacts) => facts.takeHome - facts.budget;
/** Put away a month, as far as the budget knows. */
export const budgetSaving = (facts: RetirementFacts, leftoverSaved: number) => facts.paycheckSaving + facts.goalSaving + (Math.max(0, leftOver(facts)) * leftoverSaved) / 100;
