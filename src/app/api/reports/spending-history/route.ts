import { NextRequest, NextResponse } from "next/server";
import { getActiveAccountId } from "@/lib/account-context";
import { hasAdvancedReporting, loadBudgetReviewRows } from "@/lib/budget-review-data";
import { buildLedger, historyMonths, LONGEST_HISTORY, type LedgerCategory } from "@/lib/spending-history/ledger";
import { getAuthenticatedUser } from "@/lib/supabase-queries";

/** Purchases and refunds for so many complete months and the one in progress. The views work out the rest. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const asOf = params.get("asOf") ?? "", complete = Number(params.get("months") ?? LONGEST_HISTORY);
  const real = /^\d{4}-\d{2}-\d{2}$/.test(asOf) && Number.isFinite(Date.parse(asOf)) && new Date(asOf).toISOString().slice(0, 10) === asOf;
  if (!real || asOf < "1900-01-01" || asOf > "2100-12-31" || !Number.isInteger(complete) || complete < 1 || complete > LONGEST_HISTORY)
    return NextResponse.json({ error: "Choose valid report dates." }, { status: 400 });
  try {
    const { supabase } = await getAuthenticatedUser();
    const budgetId = await getActiveAccountId();
    if (!budgetId) return NextResponse.json({ error: "No budget is open" }, { status: 400 });
    if (!(await hasAdvancedReporting(supabase, budgetId)))
      return NextResponse.json({ error: "Turn on Advanced Reporting to use this report." }, { status: 403 });
    const [{ categories, transactions }, first] = await Promise.all([
      loadBudgetReviewRows(supabase, budgetId, `${historyMonths(asOf, complete)[0]}-01`, asOf),
      supabase.from("transactions").select("date").eq("budget_account_id", budgetId).order("date", { ascending: true }).limit(1).maybeSingle(),
    ]);
    if (first.error) throw first.error;
    return NextResponse.json(
      buildLedger({ budgetId, asOf, complete, first: first.data?.date ?? null, transactions, categories: categories as LedgerCategory[] }),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Unable to load spending history:", error);
    return NextResponse.json({ error: "Your spending history couldn’t be loaded completely. Please try again." }, { status: 500 });
  }
}
