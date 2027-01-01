import { addUpBudgets, type ForecastBudget } from "../forecast-budgets";
import { calculateStreamMonthlyNet, calculateStreamPreTaxDeductions } from "../income-calculations";
import type { Goal, IncomeStream, NonCashAsset } from "../types";

/** What the retirement page needs from one budget, on top of what classic's forecast uses. */
export interface RetirementBudget extends ForecastBudget {
  categories: (ForecastBudget["categories"][number] & { is_goal?: boolean | null })[];
  goals: Pick<Goal, "purpose" | "monthly_contribution" | "status">[];
}

export interface Holding {
  id: number;
  budgetId: number;
  name: string;
  value: number;
  /** Null when nobody set one. */
  growth: number | null;
  /** pretax is taxed when it comes out, regular isn't, and kept only counts once it's sold. */
  kind: "pretax" | "regular" | "kept";
  /** It wasn't marked as pre-tax, but its name says so. */
  byName: boolean;
  property: boolean;
}
export interface Debt {
  id: number;
  budgetId: number;
  name: string;
  balance: number;
  rate: number;
  /** A month. Null when nobody recorded one. */
  payment: number | null;
  /** The year it's due to be paid off, when that's recorded and still ahead. */
  ends: number | null;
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
  /** Saved for retirement a month, from each place. */
  paycheckSaving: number;
  goalSaving: number;
}

const PRETAX = /\b(401\s*\(?k\)?|403\s*\(?b\)?|457\s*\(?b?\)?|tsp|thrift savings|(traditional|rollover|sep|simple)\s+ira)(?![a-z0-9])/i;
const ROTH = /\broth\b/i;
const SAVES_FOR_RETIREMENT = /\b(401\s*\(?k|403\s*\(?b|457|tsp|thrift savings|ira|roth|pension|retirement)(?![a-z0-9])/i;
const LASTS = /\b(pension|annuity|social security|ssdi|ssa|disability|retirement|rmd)\b/i;
const SOCIAL_SECURITY = /\b(social security|ssa)\b/i;

const amount = (value: unknown) => Number(value) || 0;

function holding(asset: NonCashAsset, budgetId: number): Holding {
  const invested = asset.asset_type === "investment" || asset.asset_type === "cryptocurrency";
  const byName = invested && !asset.is_rmd_qualified && PRETAX.test(asset.name) && !ROTH.test(asset.name);
  const growth = amount(asset.estimated_return_percentage);
  return {
    id: asset.id, budgetId, name: asset.name, value: amount(asset.current_value),
    // New assets start at 0%, so an investment that says 0 is one nobody set.
    growth: invested && growth === 0 ? null : growth,
    kind: asset.is_rmd_qualified || byName ? "pretax" : invested || asset.is_liquid ? "regular" : "kept",
    byName, property: asset.asset_type === "real_estate",
  };
}

/** One picture of every budget that counts. */
export function retirementFacts(budgets: RetirementBudget[], birthYear: number, year: number): RetirementFacts {
  const all = addUpBudgets(budgets);
  const streams = all.incomeStreams.filter(({ include_in_budget }) => include_in_budget);
  const goesOn = (stream: IncomeStream) => stream.linked_non_cash_asset_id != null || LASTS.test(stream.name);
  const lasting = streams.filter(goesOn).map((stream): LastingIncome => ({
    name: stream.name, monthly: calculateStreamMonthlyNet(stream), assetId: stream.linked_non_cash_asset_id ?? null, socialSecurity: SOCIAL_SECURITY.test(stream.name),
  }));
  const lastingGross = streams.filter(goesOn).reduce((sum, stream) => sum + amount(stream.annual_income), 0);
  const active = budgets.flatMap(({ goals }) => goals).filter(({ status }) => status === "active" || status === "overdue");
  const paycheckSaving = streams.filter((stream) => !goesOn(stream)).reduce((sum, stream) => sum + calculateStreamPreTaxDeductions(
    (stream.pre_tax_deduction_items ?? []).filter(({ name }) => SAVES_FOR_RETIREMENT.test(name)), stream.annual_income, stream.pay_frequency, stream.include_extra_paychecks,
  ), 0);
  return {
    year, birthYear,
    cash: all.accounts.filter(({ include_in_totals }) => include_in_totals === true).reduce((sum, { balance }) => sum + amount(balance), 0),
    cards: all.creditCards.reduce((sum, { current_balance }) => sum + amount(current_balance), 0),
    holdings: budgets.flatMap(({ id, assets }) => assets.map((asset) => holding(asset, id))),
    debts: budgets.flatMap(({ id, loans }) => loans.map((loan) => ({ loan, budgetId: id }))).filter(({ loan }) => loan.include_in_net_worth === true && amount(loan.balance) > 0).map(({ loan, budgetId }): Debt => {
      const ends = loan.maturity_date ? Number(loan.maturity_date.slice(0, 4)) : null;
      return {
        id: loan.id, budgetId, name: loan.name, balance: amount(loan.balance), rate: amount(loan.interest_rate), payment: amount(loan.minimum_payment) || null,
        ends: ends && ends >= year ? ends : null, assetId: loan.linked_non_cash_asset_id ?? null,
      };
    }),
    lasting,
    workPay: all.monthlyNetIncome - lasting.reduce((sum, { monthly }) => sum + monthly, 0),
    workGross: Math.max(0, all.annualIncome - lastingGross),
    takeHome: all.monthlyNetIncome,
    budget: all.monthlyBudget,
    goalFunding: budgets.flatMap(({ categories }) => categories).filter(({ is_goal, is_system, is_buffer }) => is_goal && !is_system && !is_buffer).reduce((sum, { monthly_amount }) => sum + amount(monthly_amount), 0),
    paycheckSaving,
    goalSaving: active.filter(({ purpose }) => purpose === "retirement").reduce((sum, { monthly_contribution }) => sum + amount(monthly_contribution), 0),
  };
}

/** A fixed monthly payment that clears a balance over this many months. */
function paymentFor({ balance, rate }: Debt, months: number) {
  const monthly = rate / 1200;
  return monthly ? (balance * monthly) / (1 - (1 + monthly) ** -months) : balance / months;
}

export interface Payoff { /** Paid each year, from this one. */ paid: number[]; /** Owed at the start of each year. */ owed: number[]; /** The first year without payments, or null if it never ends. */ clear: number | null }

/** How a loan winds down. A recorded payoff date wins, since a mortgage payment often has taxes and insurance in it. */
export function payoff(debt: Debt, year: number, years: number): Payoff | null {
  const months = debt.ends === null ? null : (debt.ends - year + 1) * 12;
  const payment = debt.payment ?? (months ? paymentFor(debt, months) : null);
  if (payment === null) return null;
  const toPrincipal = months ? paymentFor(debt, months) : payment;
  const paid: number[] = [], owed: number[] = [];
  let balance = debt.balance, clear: number | null = null;
  for (let at = 0; at < years; at++) {
    owed.push(balance);
    let spent = 0;
    for (let month = 0; month < 12 && balance > 0.005; month++) {
      const due = balance * (1 + debt.rate / 1200);
      // With a payoff date, every payment is the recorded one. Without, the last one is only what's left.
      spent += months ? payment : Math.min(payment, due);
      balance = Math.max(0, due - toPrincipal);
    }
    if (balance <= 0.005) balance = 0;
    if (balance === 0 && clear === null) clear = year + at + 1;
    paid.push(spent);
  }
  return { paid, owed, clear };
}

/** Loan payments a month today. */
export const loanPayments = ({ debts, year }: RetirementFacts) => debts.reduce((sum, debt) => sum + (debt.payment ?? (debt.ends === null ? 0 : paymentFor(debt, (debt.ends - year + 1) * 12))), 0);

/** Living costs a month, from the budget: no goals, which stop, and no loan payments, which are added until they end. */
export const budgetSpending = (facts: RetirementFacts) => Math.max(0, facts.budget - facts.goalFunding - loanPayments(facts));

/** What the budget doesn't give a job each month. Negative when more is planned than comes in. */
export const leftOver = (facts: RetirementFacts) => facts.takeHome - facts.budget;
/** Put away a month, as far as the budget knows. */
export const budgetSaving = (facts: RetirementFacts, leftoverSaved: number) => facts.paycheckSaving + facts.goalSaving + (Math.max(0, leftOver(facts)) * leftoverSaved) / 100;
