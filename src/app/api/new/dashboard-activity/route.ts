import { NextRequest, NextResponse } from "next/server";
import { getActiveAccountId } from "@/lib/account-context";
import { completedReportMonths } from "@/lib/budget-review";
import {
  summarizeDashboardActivity,
  type ActivityTransaction,
} from "@/lib/dashboard-activity";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const today = params.get("today") ?? "";
  let start: string;
  try {
    start = completedReportMonths(today)[0] + "-01";
  } catch {
    return NextResponse.json(
      { error: "Invalid dashboard date." },
      { status: 400 },
    );
  }
  try {
    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId || params.get("accountId") !== String(accountId)) {
      return NextResponse.json(
        { error: "Your active budget changed." },
        { status: 409 },
      );
    }
    const rows = await fetchAllPages(async (from, to) => {
      const { data, error } = await supabase
        .from("transactions")
        .select(
          "date,description,total_amount,transaction_type,account_id,credit_card_id,splits:transaction_splits(category_id,amount,categories(name))",
        )
        .eq("budget_account_id", accountId)
        .gte("date", start)
        .lte("date", today)
        .order("id", { ascending: true })
        .range(from, to)
        .returns<ActivityTransaction[]>();
      if (error) throw error;
      return data ?? [];
    });
    return NextResponse.json(summarizeDashboardActivity(rows, today), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("Unable to load dashboard activity", error);
    return NextResponse.json(
      { error: "Could not load dashboard activity." },
      { status: 500 },
    );
  }
}
