import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { getActiveAccountId } from "@/lib/account-context";
import { getUserSubscription, isPremiumUser } from "@/lib/subscription-utils";
import { loadBudgetReviewRows } from "@/lib/budget-review-data";
import {
  parseReportPeriod,
  comparisonPeriod,
  completedReportMonths,
  summarizeBudgetReview,
  type ReportCategory,
} from "@/lib/budget-review";
export async function GET(request: NextRequest) {
  let period, months;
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
    months = completedReportMonths(
      request.nextUrl.searchParams.get("asOf") ||
        new Date().toISOString().slice(0, 10),
    );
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
      return NextResponse.json({ error: "No active account" }, { status: 400 });
    const [subscription, flag] = await Promise.all([
      getUserSubscription(accountId),
      supabase
        .from("user_feature_flags")
        .select("enabled")
        .eq("account_id", accountId)
        .eq("feature_name", "advanced_reporting")
        .maybeSingle(),
    ]);
    if (flag.error) throw flag.error;
    const advanced = isPremiumUser(subscription) && flag.data?.enabled === true;
    const comparison = advanced ? comparisonPeriod(period) : null;
    const historyMonths = advanced ? months : [];
    const lower = [
      period.start,
      comparison?.start,
      historyMonths.length ? `${historyMonths[0]}-01` : null,
    ].filter(Boolean) as string[];
    const upper = [
      period.end,
      comparison?.end,
      historyMonths.length
        ? new Date(
            Date.UTC(
              Number(months[2].slice(0, 4)),
              Number(months[2].slice(5, 7)),
              0,
            ),
          )
            .toISOString()
            .slice(0, 10)
        : null,
    ].filter(Boolean) as string[];
    const {categories,transactions} = await loadBudgetReviewRows(supabase,accountId,
      period.start ? lower.sort()[0] : null, period.end ? upper.sort().at(-1)! : null);
    if (categoryId !== null && !categories.some((c) => c.id === categoryId))
      return NextResponse.json(
        { error: "Envelope not found" },
        { status: 404 },
      );
    return NextResponse.json(
      summarizeBudgetReview(
        transactions,
        categories as ReportCategory[],
        period,
        comparison,
        historyMonths,
        request.nextUrl.searchParams.get("includeSystem") === "true",
        categoryId,
      ),
    );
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
