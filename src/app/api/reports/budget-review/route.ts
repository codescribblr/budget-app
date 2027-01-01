import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { getActiveAccountId } from "@/lib/account-context";
import {
  hasAdvancedReporting,
  loadBudgetReviewRows,
} from "@/lib/budget-review-data";
import {
  parseReportPeriod,
  comparisonPeriod,
  summarizeBudgetReview,
  type ReportCategory,
} from "@/lib/budget-review";
export async function GET(request: NextRequest) {
  let period;
  const rawCategory = request.nextUrl.searchParams.get("categoryId");
  const categoryId = rawCategory ? Number(rawCategory) : null;
  if (
    rawCategory &&
    (!/^\d+$/.test(rawCategory) ||
      !Number.isSafeInteger(categoryId) ||
      categoryId! <= 0)
  )
    return NextResponse.json({ error: "Invalid envelope" }, { status: 400 });
  try {
    period = parseReportPeriod(request.nextUrl.searchParams);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid dates" },
      { status: 400 },
    );
  }
  try {
    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId)
      return NextResponse.json({ error: "No budget is open" }, { status: 400 });
    const advanced = await hasAdvancedReporting(supabase, accountId);
    const comparison = advanced ? comparisonPeriod(period) : null;
    const { categories, transactions } = await loadBudgetReviewRows(
      supabase,
      accountId,
      comparison?.start ?? period.start,
      period.end,
    );
    if (categoryId !== null && !categories.some((c) => c.id === categoryId))
      return NextResponse.json(
        { error: "Envelope not found" },
        { status: 404 },
      );
    return NextResponse.json({
      ...summarizeBudgetReview(
        transactions,
        categories as ReportCategory[],
        period,
        comparison,
        [],
        request.nextUrl.searchParams.get("includeSystem") === "true",
        categoryId,
      ),
      advanced,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized")
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Unable to load budget review:", error);
    return NextResponse.json(
      { error: "Reports could not be loaded completely. Please try again." },
      { status: 500 },
    );
  }
}
