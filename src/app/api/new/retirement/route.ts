import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { guardedPreferenceUpdate } from "@/lib/guarded-preference-route";
import { loadForecastBudgets } from "@/lib/load-forecast-budgets";
import { requireRetirementPlanningNetWorthAccess } from "@/lib/net-worth-api-guard";
import { daysBetween } from "@/lib/recurring-charges/schedule";
import { onlyForRentals } from "@/lib/retirement/facts";
import { settingsProblem } from "@/lib/retirement/plan";
import { actualSpending, monthsBefore, type ActualSpending, type SpendingEnvelope, type SpendingRow } from "@/lib/retirement/spending";
import type { RetirementPage } from "@/lib/retirement/page";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";

type Supabase = Awaited<ReturnType<typeof getAuthenticatedUser>>["supabase"];
// The reader's own day. Theirs can only be a day off from the server's.
const scope = z.iso.date().refine((day) => Math.abs(daysBetween(day, new Date().toISOString().slice(0, 10))) <= 1);

/** What the last months really cost to live, so without budgets that only run rentals. The page works without it, so a failure is only a gap. */
async function spending(supabase: Supabase, budgets: number[], today: string): Promise<ActualSpending | null> {
  const { start, end } = monthsBefore(today);
  const page = <Row>(table: string, columns: string, budget: string, id: number, dates: boolean) => fetchAllPages<Row>(async (from, to) => {
    let query = supabase.from(table).select(columns).eq(budget, id);
    if (dates) query = query.gte("date", start).lt("date", end);
    const { data, error } = await query.order("id").range(from, to);
    if (error) throw error;
    return data as Row[];
  });
  try {
    const found = await Promise.all(budgets.map((id) => Promise.all([
      page<SpendingRow>("transactions", "id,date,total_amount,transaction_type,splits:transaction_splits(category_id,amount)", "budget_account_id", id, true),
      page<SpendingEnvelope>("categories", "id,is_system,is_buffer,is_goal", "account_id", id, false),
    ])));
    return actualSpending(found.flatMap(([rows]) => rows), found.flatMap(([, envelopes]) => envelopes));
  } catch (error) {
    console.error("Unable to add up spending for retirement", error);
    return null;
  }
}

/** Everything the retirement page starts from: the budgets that count, when they were born, and their saved plan. */
export async function GET(request: NextRequest) {
  const denied = await requireRetirementPlanningNetWorthAccess();
  if (denied) return denied;
  const today = scope.safeParse(request.nextUrl.searchParams.get("today"));
  if (!today.success) return NextResponse.json({ error: "Check your device’s date and try again." }, { status: 400 });
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const [{ budgets, budgetCount }, profile, plan] = await Promise.all([
      loadForecastBudgets(),
      supabase.from("user_profiles").select("birth_year,revision").eq("user_id", user.id).maybeSingle(),
      supabase.from("forecast_settings").select("settings,revision").eq("user_id", user.id).maybeSingle(),
    ]);
    if (profile.error) throw profile.error;
    if (plan.error) throw plan.error;
    const page: RetirementPage = {
      budgets, budgetCount, userId: user.id,
      birthYear: profile.data?.birth_year ?? null, profileRevision: profile.data?.revision ?? null,
      plan: plan.data?.settings ?? null, planRevision: plan.data?.revision ?? null,
      spending: await spending(supabase, budgets.filter((budget) => !onlyForRentals(budget)).map(({ id }) => id), today.data),
    };
    return NextResponse.json(page, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Unable to load the retirement plan", error);
    return NextResponse.json({ error: "Your retirement plan couldn’t load. Please try again." }, { status: 500 });
  }
}

/** Saves what changed on the page and leaves everything else in the plan as it was, since classic keeps more in it. */
export async function PATCH(request: NextRequest) {
  const denied = await requireRetirementPlanningNetWorthAccess();
  if (denied) return denied;
  try {
    const { settings, expectedRevision, expectedUserId } = (await request.json().catch(() => null)) ?? {};
    const problem = settingsProblem(settings);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    if (expectedRevision === undefined || !expectedUserId) return NextResponse.json({ error: "Reload your plan before saving." }, { status: 400 });
    const { supabase, user } = await getAuthenticatedUser();
    const saved = await supabase.from("forecast_settings").select("settings").eq("user_id", user.id).maybeSingle();
    if (saved.error) throw saved.error;
    // The whole plan goes back. The database function keeps whatever it isn't sent, so this gives the same result as sending only the change.
    // A change between this read and the save still shows up there as a newer revision, so nothing is lost.
    return (await guardedPreferenceUpdate("forecast", { settings: { ...saved.data?.settings, ...settings }, expectedRevision, expectedUserId }))!;
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Unable to save the retirement plan", error);
    return NextResponse.json({ error: "Your plan couldn’t be saved. Your changes are still here." }, { status: 500 });
  }
}
