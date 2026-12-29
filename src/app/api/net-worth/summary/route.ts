import { NextRequest, NextResponse } from "next/server";
import { getActiveAccountId } from "@/lib/account-context";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { requireRetirementPlanningNetWorthAccess } from "@/lib/net-worth-api-guard";
import { loadWorth } from "@/lib/net-worth-data";
import { withoutDetails } from "@/lib/net-worth-report";

/** The open budget's net worth. `/api/net-worth/all` adds up every budget that counts. */
export async function GET(request: NextRequest) {
  const denied = await requireRetirementPlanningNetWorthAccess();
  if (denied) return denied;
  try {
    const { supabase } = await getAuthenticatedUser();
    const budgetId = await getActiveAccountId();
    if (!budgetId) return NextResponse.json({ error: "No budget is open." }, { status: 400 });
    const report = await loadWorth(supabase, budgetId);
    return NextResponse.json(request.nextUrl.searchParams.get("details") === "true" ? report : withoutDetails(report));
  } catch (error: unknown) {
    if (error instanceof Error && error.message === "Unauthorized")
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Net worth summary error:", error);
    return NextResponse.json({ error: "Failed to load net worth data. Please try again." }, { status: 500 });
  }
}
