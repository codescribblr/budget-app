import type { RetirementBudget } from "./retirement/facts";
import { getAuthenticatedUser, parseIncomeStreamFromRow } from "./supabase-queries";
import { budgetsWithCounting, thatCount } from "./what-counts";

/** Every budget that counts in retirement, with its goals. One that can't be read fails the whole request. */
export async function loadForecastBudgets(): Promise<{ budgets: RetirementBudget[]; budgetCount: number }> {
  const { supabase } = await getAuthenticatedUser();
  const all = await budgetsWithCounting();
  const budgets = await Promise.all(thatCount(all, "retirement").map(async ({ accountId, accountName }): Promise<RetirementBudget> => {
    const from = async (table: string, order: string) => {
      const { data, error } = await supabase.from(table).select("*").eq("account_id", accountId).order(order);
      if (error) throw error;
      return data;
    };
    const [accounts, assets, loans, creditCards, categories, streams, settings, goals] = await Promise.all([
      from("accounts", "name"), from("non_cash_assets", "name"), from("loans", "sort_order"), from("credit_cards", "name"),
      from("categories", "sort_order"), from("income_streams", "sort_order"), from("settings", "key"), from("goals", "sort_order"),
    ]);
    return {
      id: accountId, name: accountName, accounts, assets, loans, creditCards,
      categories: categories.filter(({ is_archived }) => !is_archived).map(({ monthly_amount, is_system, is_buffer, is_goal }) => ({ monthly_amount, is_system, is_buffer, is_goal })),
      goals: goals.map(({ purpose, monthly_contribution, status }) => ({ purpose, monthly_contribution, status })),
      incomeStreams: streams.map(parseIncomeStreamFromRow),
      settings: Object.fromEntries(settings.map(({ key, value }) => [key, value])),
    };
  }));
  return { budgets, budgetCount: all.length };
}
