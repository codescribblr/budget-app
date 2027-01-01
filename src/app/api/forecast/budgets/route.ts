import { NextResponse } from "next/server";
import { loadForecastBudgets } from "@/lib/load-forecast-budgets";
import { requireRetirementPlanningNetWorthAccess } from "@/lib/net-worth-api-guard";

/** What the retirement forecast needs from every budget that counts in it. One that can't be read fails the whole request. */
export async function GET() {
  const denied = await requireRetirementPlanningNetWorthAccess();
  if (denied) return denied;
  try {
    return NextResponse.json(await loadForecastBudgets());
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Error loading budgets for the retirement forecast:", error);
    return NextResponse.json({ error: "Your forecast couldn’t load. Please try again." }, { status: 500 });
  }
}
