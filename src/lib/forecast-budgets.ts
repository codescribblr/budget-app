import { getCreditCardBalanceOwed } from "./credit-card-balance";
import { calculateAggregateMonthlyNetIncome } from "./income-calculations";
import type { Account, Category, CreditCard, IncomeStream, Loan, NonCashAsset } from "./types";

/** What the retirement forecast needs from one budget. */
export interface ForecastBudget {
  id: number;
  name: string;
  accounts: Account[];
  assets: NonCashAsset[];
  loans: Loan[];
  creditCards: CreditCard[];
  categories: Pick<Category, "monthly_amount" | "is_system" | "is_buffer">[];
  incomeStreams: IncomeStream[];
  /** Holds the income of a budget that never moved to income streams. */
  settings: Record<string, string>;
}

/** Income saved before income streams existed. */
function olderIncome(settings: Record<string, string>) {
  const annual = parseFloat(settings.annual_income || settings.annual_salary || "0") || 0;
  if (!annual) return { annual: 0, monthlyNet: 0 };
  const taxRate = parseFloat(settings.tax_rate || "0");
  let deductions = 0;
  try {
    const paychecks = { weekly: 52 / 12, "bi-weekly": settings.include_extra_paychecks === "true" ? 26 / 12 : 2, "semi-monthly": 2 }[settings.pay_frequency] ?? 1;
    for (const item of JSON.parse(settings.pre_tax_deduction_items || "[]") as { type: string; value: number }[])
      deductions += item.type === "percentage" ? (annual * item.value) / 100 / 12 : item.value * paychecks;
  } catch { /* Unreadable deductions count as none. */ }
  return { annual, monthlyNet: annual / 12 - deductions - (annual * taxRate) / 12 };
}

/** Every budget as if it were one. Income is worked out for each budget first, since one may have streams and another only older settings. */
export function addUpBudgets(budgets: ForecastBudget[]) {
  const incomes = budgets.map(({ incomeStreams, settings }) => incomeStreams.length
    ? { annual: incomeStreams.filter((stream) => stream.include_in_budget).reduce((sum, stream) => sum + (stream.annual_income || 0), 0), monthlyNet: calculateAggregateMonthlyNetIncome(incomeStreams) }
    : olderIncome(settings));
  return {
    accounts: budgets.flatMap(({ accounts }) => accounts),
    assets: budgets.flatMap(({ assets }) => assets),
    loans: budgets.flatMap(({ loans }) => loans),
    // The same rule as net worth: a credit on a card isn't money you own.
    creditCards: budgets.flatMap(({ creditCards }) => creditCards.map((card) => ({ ...card, current_balance: getCreditCardBalanceOwed(card) }))),
    incomeStreams: budgets.flatMap(({ incomeStreams }) => incomeStreams),
    monthlyBudget: budgets.flatMap(({ categories }) => categories).filter((category) => !category.is_system && !category.is_buffer).reduce((sum, category) => sum + Number(category.monthly_amount || 0), 0),
    monthlyNetIncome: incomes.reduce((sum, { monthlyNet }) => sum + monthlyNet, 0),
    annualIncome: incomes.reduce((sum, { annual }) => sum + annual, 0),
  };
}
