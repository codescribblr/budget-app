import { EARLIEST_CLAIM, LATEST_CLAIM } from "./rules";

export type LifeEventType = "liquidation" | "windfall" | "expense_change" | "one_time_expense";
/** Classic saves these too. `amount` is in the dollars of the year it happens, and a spending change is for a whole year. */
export interface LifeEvent {
  id: string;
  type: LifeEventType;
  year: number;
  assetId?: number;
  amount?: number;
  description?: string;
}
export type SocialSecurityLevel = "full" | "reduced" | "half" | "none";

/** What somebody chose. Everything else comes from their budgets. Money is in today's dollars. */
export interface RetirementPlan {
  retirementAge: number;
  throughAge: number;
  /** Living costs a month after retiring, without loan payments. Null follows the budget. */
  spending: number | null;
  /** Put away a month until then. Null follows the budget. */
  saving: number | null;
  /** From classic: the share of what the budget leaves over that gets saved, while `saving` is null. */
  leftoverSaved: number;
  socialSecurityAge: number;
  socialSecurity: SocialSecurityLevel;
  /** A year at full retirement age, from their statement. Null uses our estimate. */
  socialSecurityAmount: number | null;
  /** Pension and such, a year, after tax. */
  otherIncome: number;
  growth: number;
  cashGrowth: number;
  inflation: number;
  raises: number;
  tax: number;
  events: LifeEvent[];
  excluded: number[];
  savePaidOffLoans: boolean;
}

export const STARTING_PLAN: RetirementPlan = {
  retirementAge: 67, throughAge: 95, spending: null, saving: null, leftoverSaved: 0, socialSecurityAge: 67, socialSecurity: "full", socialSecurityAmount: null,
  otherIncome: 0, growth: 6, cashGrowth: 1, inflation: 3, raises: 3, tax: 12, events: [], excluded: [], savePaidOffLoans: false,
};

type Saved = Record<string, unknown>;
const number = (value: unknown, low: number, high: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : null;
const EVENT_TYPES: readonly string[] = ["liquidation", "windfall", "expense_change", "one_time_expense"];
const isEvent = (value: unknown): value is LifeEvent => {
  const event = value as LifeEvent | null;
  return !!event && typeof event === "object" && typeof event.id === "string" && EVENT_TYPES.includes(event.type) && Number.isInteger(event.year);
};

/** A plan from what's saved, whichever page saved it. Nothing saved is a fresh start. */
export function readPlan(saved: Saved | null): RetirementPlan {
  if (!saved) return STARTING_PLAN;
  const level = saved.social_security_benefit_level;
  return {
    // Classic starts these at 90, 20% and 4% until somebody changes them.
    retirementAge: number(saved.retirement_age, 18, 100) ?? 67,
    throughAge: number(saved.forecast_age, 30, 120) ?? 90,
    spending: number(saved.retirement_monthly_spending, 0, MOST),
    saving: number(saved.retirement_monthly_saving, 0, MOST),
    leftoverSaved: number(saved.savings_rate, 0, 100) ?? 20,
    socialSecurityAge: number(saved.social_security_start_age, EARLIEST_CLAIM, LATEST_CLAIM) ?? 67,
    socialSecurity: level === "none" || level === "half" ? level : saved.social_security_reduced === true ? "reduced" : "full",
    socialSecurityAmount: number(saved.social_security_amount, 0, MOST),
    otherIncome: number(saved.other_retirement_income, 0, MOST) ?? 0,
    growth: number(saved.investment_growth_rate, 0, 15) ?? STARTING_PLAN.growth,
    cashGrowth: number(saved.cash_growth_rate, 0, 15) ?? STARTING_PLAN.cashGrowth,
    inflation: number(saved.inflation_rate, 0, 50) ?? 4,
    raises: number(saved.income_growth_rate, 0, 100) ?? 3,
    tax: number(saved.retirement_tax_rate, 0, 50) ?? STARTING_PLAN.tax,
    events: Array.isArray(saved.timeline_events) ? saved.timeline_events.filter(isEvent) : [],
    excluded: Array.isArray(saved.excluded_asset_ids) ? saved.excluded_asset_ids.filter((id): id is number => Number.isInteger(id)) : [],
    savePaidOffLoans: saved.save_paid_off_loans === true,
  };
}

const MOST = 999_999_999;
const saves: { [Key in keyof RetirementPlan]: (plan: RetirementPlan) => Saved } = {
  retirementAge: (plan) => ({ retirement_age: plan.retirementAge }),
  throughAge: (plan) => ({ forecast_age: plan.throughAge }),
  spending: (plan) => ({ retirement_monthly_spending: plan.spending }),
  saving: (plan) => ({ retirement_monthly_saving: plan.saving }),
  leftoverSaved: (plan) => ({ savings_rate: plan.leftoverSaved }),
  socialSecurityAge: (plan) => ({ social_security_start_age: plan.socialSecurityAge }),
  // Classic knows full, half and none, so a smaller cut is a full benefit there.
  socialSecurity: ({ socialSecurity: level }) => ({ social_security_benefit_level: level === "reduced" ? "full" : level, social_security_reduced: level === "reduced" }),
  socialSecurityAmount: (plan) => ({ social_security_amount: plan.socialSecurityAmount }),
  otherIncome: (plan) => ({ other_retirement_income: plan.otherIncome }),
  growth: (plan) => ({ investment_growth_rate: plan.growth }),
  cashGrowth: (plan) => ({ cash_growth_rate: plan.cashGrowth }),
  inflation: (plan) => ({ inflation_rate: plan.inflation }),
  raises: (plan) => ({ income_growth_rate: plan.raises }),
  tax: (plan) => ({ retirement_tax_rate: plan.tax }),
  events: (plan) => ({ timeline_events: plan.events }),
  excluded: (plan) => ({ excluded_asset_ids: plan.excluded }),
  savePaidOffLoans: (plan) => ({ save_paid_off_loans: plan.savePaidOffLoans }),
};
const keys = Object.keys(saves) as (keyof RetirementPlan)[];

export const changedKeys = (before: RetirementPlan, after: RetirementPlan) => keys.filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));

/** What to save. A first save writes all of it, so classic and the assistant don't fall back on starting points of their own. */
export const planSettings = (before: RetirementPlan | null, after: RetirementPlan): Saved =>
  Object.assign({}, ...(before ? changedKeys(before, after) : keys).map((key) => saves[key](after)));

const limits: Record<string, { low: number; high: number; whole?: boolean; optional?: boolean; says: string }> = {
  retirement_age: { low: 18, high: 100, whole: true, says: "Choose a retirement age from 18 to 100." },
  forecast_age: { low: 30, high: 120, whole: true, says: "Plan through an age from 30 to 120." },
  retirement_monthly_spending: { low: 0, high: MOST, optional: true, says: "Enter monthly spending of zero or more." },
  retirement_monthly_saving: { low: 0, high: MOST, optional: true, says: "Enter monthly saving of zero or more." },
  savings_rate: { low: 0, high: 100, says: "Enter a savings rate from 0 to 100%." },
  social_security_start_age: { low: EARLIEST_CLAIM, high: LATEST_CLAIM, whole: true, says: "Social Security can start from 62 to 70." },
  social_security_amount: { low: 0, high: MOST, optional: true, says: "Enter a Social Security amount of zero or more." },
  other_retirement_income: { low: 0, high: MOST, says: "Enter other income of zero or more." },
  investment_growth_rate: { low: 0, high: 15, says: "Enter investment growth from 0 to 15%." },
  cash_growth_rate: { low: 0, high: 15, says: "Enter interest on cash from 0 to 15%." },
  inflation_rate: { low: 0, high: 15, says: "Enter inflation from 0 to 15%." },
  income_growth_rate: { low: 0, high: 15, says: "Enter yearly raises from 0 to 15%." },
  retirement_tax_rate: { low: 0, high: 50, says: "Enter a tax rate from 0 to 50%." },
};

/** Why these settings can't be saved, or null. Only what this page saves gets through. */
export function settingsProblem(settings: unknown): string | null {
  if (!settings || typeof settings !== "object" || Array.isArray(settings) || !Object.keys(settings).length) return "There’s nothing to save.";
  for (const [key, value] of Object.entries(settings)) {
    const limit = limits[key];
    if (limit) {
      if (limit.optional && value === null) continue;
      if (typeof value !== "number" || !(value >= limit.low && value <= limit.high) || (limit.whole && !Number.isInteger(value))) return limit.says;
    } else if (key === "social_security_benefit_level") {
      if (!["full", "half", "none"].includes(value)) return "Choose how much Social Security to count.";
    } else if (key === "social_security_reduced" || key === "save_paid_off_loans") {
      if (typeof value !== "boolean") return "Check your plan and try again.";
    } else if (key === "excluded_asset_ids") {
      if (!Array.isArray(value) || value.length > 500 || !value.every(Number.isSafeInteger)) return "Check which accounts count and try again.";
    } else if (key === "timeline_events") {
      if (!Array.isArray(value) || value.length > 100 || !value.every((event) => isEvent(event) && !eventProblem(event))) return "Check what happens along the way and try again.";
    } else return "Check your plan and try again.";
  }
  return null;
}

/** Why this can't go in the plan, or null. */
export function eventProblem(event: LifeEvent): string | null {
  if (event.year < 1900 || event.year > 2200) return "Choose when it happens.";
  if (event.description !== undefined && (typeof event.description !== "string" || event.description.length > 200)) return "Use a shorter name.";
  if (event.type === "liquidation") return Number.isSafeInteger(event.assetId) ? null : "Choose what you’d sell.";
  return typeof event.amount === "number" && event.amount >= 0 && event.amount <= MOST && (event.amount > 0 || event.type === "expense_change") ? null : "Enter an amount.";
}
