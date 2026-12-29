import { NextResponse } from "next/server";
import type { ForecastBudget } from "@/lib/forecast-budgets";
import { requireRetirementPlanningNetWorthAccess } from "@/lib/net-worth-api-guard";
import { getAuthenticatedUser, parseIncomeStreamFromRow } from "@/lib/supabase-queries";
import { budgetsWithCounting, thatCount } from "@/lib/what-counts";

/** What the retirement forecast needs from every budget that counts in it. One that can't be read fails the whole request. */
export async function GET() {
  const denied = await requireRetirementPlanningNetWorthAccess();
  if (denied) return denied;
  try {
    const { supabase } = await getAuthenticatedUser();
    const all = await budgetsWithCounting();
    const budgets = await Promise.all(thatCount(all, "retirement").map(async ({ accountId, accountName }): Promise<ForecastBudget> => {
      const from = async (table: string, order: string) => {
        const { data, error } = await supabase.from(table).select("*").eq("account_id", accountId).order(order);
        if (error) throw error;
        return data;
      };
      const [accounts, assets, loans, creditCards, categories, streams, settings] = await Promise.all([
        from("accounts", "name"), from("non_cash_assets", "name"), from("loans", "sort_order"), from("credit_cards", "name"),
        from("categories", "sort_order"), from("income_streams", "sort_order"), from("settings", "key"),
      ]);
      return {
        id: accountId, name: accountName, accounts, assets, loans, creditCards,
        categories: categories.filter(({ is_archived }) => !is_archived).map(({ monthly_amount, is_system, is_buffer }) => ({ monthly_amount, is_system, is_buffer })),
        incomeStreams: streams.map(parseIncomeStreamFromRow),
        settings: Object.fromEntries(settings.map(({ key, value }) => [key, value])),
      };
    }));
    return NextResponse.json({ budgets, budgetCount: all.length });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Error loading budgets for the retirement forecast:", error);
    return NextResponse.json({ error: "Your forecast couldn’t load. Please try again." }, { status: 500 });
  }
}
