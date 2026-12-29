import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { withBanks } from "@/lib/known-records";
import { requireRetirementPlanningNetWorthAccess } from "@/lib/net-worth-api-guard";
import { pastMoves } from "@/lib/move-accounts";
import { loadWorth } from "@/lib/net-worth-data";
import { combineWorth, withoutDetails, worthMoves, type AllWorthReport, type AllWorthSummary } from "@/lib/net-worth-report";
import { lookalikes } from "@/lib/same-account";
import { budgetsWithCounting, thatCount, type CountedBudget } from "@/lib/what-counts";

/**
 * Net worth across this person's budgets. Home gets the total and one number per counted budget.
 * With `details=true` it's every budget they can open, each with its own report.
 * One that can't be read fails the whole request. A total that quietly left it out would look like lost money.
 */
export async function GET(request: NextRequest) {
  const denied = await requireRetirementPlanningNetWorthAccess();
  if (denied) return denied;
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const budgets = await budgetsWithCounting();
    const counted = thatCount(budgets, "netWorth");
    const load = (wanted: CountedBudget[]) => Promise.all(wanted.map(async (budget) => ({
      id: budget.accountId, name: budget.accountName, color: budget.color, counts: counted.includes(budget), ...(await loadWorth(supabase, budget.accountId)),
    })));

    if (request.nextUrl.searchParams.get("details") !== "true") {
      const loaded = await load(counted);
      return NextResponse.json({
        all: withoutDetails(combineWorth(loaded)),
        budgets: loaded.map(({ id, name, color, counts, current }) => ({ id, name, color, counts, netWorth: current.netWorth })),
        budgetCount: budgets.length,
      } satisfies AllWorthSummary);
    }

    const loaded = await load(budgets);
    // Only two that both count can be counted twice.
    const records = combineWorth(loaded.filter(({ counts }) => counts)).items.map(({ group, id, name, budget }) => ({ kind: group, id, name, budget: budget! }));
    const { data: profile, error } = await supabase.from("user_profiles").select("different_accounts").eq("user_id", user.id).maybeSingle();
    if (error) throw error;
    const moves = await pastMoves(user);
    return NextResponse.json({
      budgets: loaded.map((budget) => ({ ...budget, moves: worthMoves(moves, budget.id) })),
      lookalikes: counted.length > 1 ? lookalikes(await withBanks(records), profile?.different_accounts ?? []) : [],
    } satisfies AllWorthReport);
  } catch (error: unknown) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Error adding up net worth:", error);
    return NextResponse.json({ error: "Your net worth couldn’t load. Please try again." }, { status: 500 });
  }
}
