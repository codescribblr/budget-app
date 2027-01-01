import { NextRequest, NextResponse } from "next/server";
import { getActiveAccountId } from "@/lib/account-context";
import { completedReportMonths } from "@/lib/budget-review";
import {
  summarizeDashboardActivity,
  type ActivityTransaction,
  type DashboardActivity,
} from "@/lib/dashboard-activity";
import { monthlySpending } from "@/lib/home-insights";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";
import { createServiceRoleClient } from "@/lib/supabase/server";

const usedDays = 90;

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
    const { supabase, user } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId || params.get("accountId") !== String(accountId)) {
      return NextResponse.json(
        { error: "Your active budget changed." },
        { status: 409 },
      );
    }
    const ledger = fetchAllPages(async (from, to) => {
      const { data, error } = await supabase
        .from("transactions")
        .select(
          "date,description,total_amount,transaction_type,account_id,credit_card_id,is_historical,splits:transaction_splits(category_id,amount,categories(name,is_system,is_buffer))",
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
    const [rows, accounts, cards, queue, used, pins] = await Promise.all([
      ledger,
      supabase.from("accounts").select("id,updated_at").eq("account_id", accountId),
      supabase.from("credit_cards").select("id,updated_at").eq("account_id", accountId),
      supabase
        .from("queued_imports")
        .select("id", { count: "exact", head: true })
        .eq("account_id", accountId)
        .in("status", ["pending", "reviewing"]),
      // Only the server can ask this, and only about the person who's signed in.
      createServiceRoleClient().rpc("usage_envelopes", {
        p_user: user.id,
        p_budget: accountId,
        p_days: usedDays,
      }),
      supabase
        .from("envelope_pins")
        .select("category_id,categories!inner(account_id)")
        .eq("user_id", user.id)
        .eq("categories.account_id", accountId),
    ]);
    const failed = accounts.error ?? cards.error ?? queue.error ?? used.error ?? pins.error;
    if (failed) throw failed;
    const changed = Object.fromEntries([
      ...accounts.data!.map((row) => [`account-${row.id}`, row.updated_at.slice(0, 10)]),
      ...cards.data!.map((row) => [`card-${row.id}`, row.updated_at.slice(0, 10)]),
    ]);
    const activity: DashboardActivity = {
      ...summarizeDashboardActivity(rows, today, changed),
      waiting: queue.count ?? 0,
      used: (used.data as { category_id: number; purchases: number; looks: number }[]).map(
        ({ category_id, purchases, looks }) => ({ id: category_id, purchases, looks }),
      ),
      pinned: pins.data!.map(({ category_id }) => category_id),
      spending: monthlySpending(rows, today),
    };
    return NextResponse.json(activity, {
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
