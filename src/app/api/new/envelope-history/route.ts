import { NextRequest, NextResponse } from "next/server";
import { getActiveAccountId } from "@/lib/account-context";
import {
  groupEnvelopeHistory,
  planningMonths,
  type PlanningCategory,
  type PlanningHistory,
  type PlanningSplit,
} from "@/lib/envelope-planning-history";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";

const headers = { "Cache-Control": "private, no-store" };
const refuse = (status: number, error: string, code?: string) =>
  NextResponse.json({ error, code }, { status, headers });

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const months = planningMonths(params.get("month") ?? "");
  if (!months.length) return refuse(400, "Choose a valid month.");
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const budgetId = await getActiveAccountId();
    if (!budgetId) return refuse(403, "Select a budget first.");
    if (params.get("budgetId") !== String(budgetId))
      return refuse(409, "Your active budget changed. Reload to continue.", "BUDGET_CHANGED");

    const start = months[0] + "-01";
    const [year, month] = months[12].split("-").map(Number);
    const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const [categories, splits] = await Promise.all([
      // A single earlier split establishes coverage for backfilled envelopes.
      // The outer join preserves envelopes with no purchases.
      fetchAllPages(async (from, to) => {
        const { data, error } = await supabase
          .from("categories")
          .select("id,created_at,is_system,is_buffer,is_archived,prior:transaction_splits(id,transactions!inner(date,budget_account_id))")
          .eq("account_id", budgetId)
          .eq("prior.transactions.budget_account_id", budgetId)
          .lt("prior.transactions.date", start)
          .limit(1, { referencedTable: "prior" })
          .order("id", { ascending: true })
          .range(from, to)
          .returns<PlanningCategory[]>();
        if (error) throw error;
        return data ?? [];
      }),
      // Page the splits themselves so a transaction crossing a page boundary
      // contributes every portion, including credits, exactly once.
      fetchAllPages(async (from, to) => {
        const { data, error } = await supabase
          .from("transaction_splits")
          .select("category_id,transaction_id,amount,transactions!inner(date,description,transaction_type,budget_account_id)")
          .eq("transactions.budget_account_id", budgetId)
          .gte("transactions.date", start)
          .lte("transactions.date", end)
          .order("id", { ascending: true })
          .range(from, to)
          .returns<PlanningSplit[]>();
        if (error) throw error;
        return data ?? [];
      }),
    ]);
    const result: PlanningHistory = {
      budgetId,
      userId: user.id,
      months,
      envelopes: groupEnvelopeHistory(budgetId, months, categories, splits),
    };
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized")
      return refuse(401, "Sign in again to view your spending.");
    return refuse(500, "Couldn’t load spending history. Please try again.");
  }
}
