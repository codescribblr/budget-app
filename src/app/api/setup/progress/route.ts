import { NextResponse } from "next/server";
import { getActiveAccountId } from "@/lib/account-context";
import { fail, setupFailure } from "@/lib/setup/server";
import { getAuthenticatedUser } from "@/lib/supabase-queries";

/** First-month milestones, read from what actually happened rather than from ticked boxes. */
export async function GET() {
  try {
    const { supabase } = await getAuthenticatedUser(), budgetId = await getActiveAccountId();
    if (!budgetId) return fail("Choose a budget first.", 400);
    const { data: setup, error } = await supabase.from("budget_setups").select("status,step,result,milestones,created_at,completed_at").eq("account_id", budgetId).maybeSingle();
    if (error) throw error;
    if (!setup) return NextResponse.json({ budgetId, status: null });
    const since = setup.completed_at ?? setup.created_at;
    // Setup's own first funding is recorded in the same transaction as completed_at.
    const after = new Date(new Date(since).getTime() + 1000).toISOString();
    const head = { count: "exact" as const, head: true };
    const [spent, funded, weekly, monthly] = await Promise.all([
      // History brought over from another app is not something they recorded here.
      supabase.from("transactions").select("id", head).eq("budget_account_id", budgetId).eq("is_historical", false),
      supabase.from("category_balance_audit").select("id", head).eq("account_id", budgetId).eq("change_type", "allocation_batch").gt("created_at", after),
      supabase.from("budget_checkins").select("cadence", head).eq("account_id", budgetId).eq("cadence", "weekly").gte("completed_at", since),
      supabase.from("budget_checkins").select("cadence", head).eq("account_id", budgetId).eq("cadence", "monthly").gte("completed_at", since),
    ]);
    for (const query of [spent, funded, weekly, monthly]) if (query.error) throw query.error;
    return NextResponse.json({ budgetId, status: setup.status, step: setup.step, result: setup.result, milestones: setup.milestones, since,
      done: { spent: !!spent.count, funded: !!funded.count, weekly: !!weekly.count, monthly: !!monthly.count } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return setupFailure(error, "Your first-month steps could not be loaded."); }
}
