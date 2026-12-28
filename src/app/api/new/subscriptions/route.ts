import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveAccountId } from "@/lib/account-context";
import { daysBetween } from "@/lib/recurring-charges/schedule";
import { readSubscriptions, saveOwn, saveSettings } from "@/lib/recurring-charges/store";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { createServiceRoleClient } from "@/lib/supabase/server";

// The first look at a long history takes a few seconds.
export const maxDuration = 60;

const id = z.coerce.number().int().positive();
const scope = z.object({
  budgetId: id,
  // The reader's own day. Theirs can only be a day off from the server's.
  today: z.iso.date().refine((day) => Math.abs(daysBetween(day, new Date().toISOString().slice(0, 10))) <= 1),
});
const alertType = z.enum(["upcoming", "increased", "unusual"]);
const onOff = z.boolean().optional();
const change = z.union([
  z.strictObject({ charge: id, choice: z.enum(["keep", "hide"]).nullable() }),
  z.strictObject({ charge: id, alert: alertType.optional(), on: z.boolean().nullable() }),
  z.strictObject({ settings: z.strictObject({ upcoming: onOff, increased: onOff, unusual: onOff, weekday: z.number().int().min(0).max(6).optional(), email: onOff, push: onOff }) }),
  z.strictObject({ system: z.enum(["old", "new"]) }),
]);
export type SubscriptionsChange = z.infer<typeof change>;

const refuse = (error: string, status: number, code?: string) => NextResponse.json({ error, code }, { status });

async function respond(input: unknown, act?: (supabase: Awaited<ReturnType<typeof getAuthenticatedUser>>["supabase"], userId: string, budgetId: number) => Promise<{ again: boolean } | NextResponse>) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const parsed = scope.safeParse(input);
    if (!parsed.success) return refuse("That request couldn’t be read. Reload the page and try again.", 400);
    const { budgetId, today } = parsed.data;
    // This checks they belong to the budget. From here on the server's client reads it.
    if ((await getActiveAccountId()) !== budgetId) return refuse("Your active budget changed. Reload to continue.", 409, "BUDGET_CHANGED");
    const done = await act?.(supabase, user.id, budgetId);
    if (done instanceof NextResponse) return done;
    const data = await readSubscriptions(createServiceRoleClient(), budgetId, user.id, today, done);
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return refuse("Unauthorized", 401);
    console.error("Subscriptions and bills failed:", error);
    return refuse("We couldn’t load your subscriptions and bills.", 500);
  }
}

export const GET = (request: NextRequest) => respond(Object.fromEntries(request.nextUrl.searchParams));

/** Changes one thing and gives back everything as it is now. Each save goes through as the person, so the database's own rules decide what they may change. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  return respond(body, async (supabase, userId, budgetId) => {
    const parsed = change.safeParse(body?.change);
    if (!parsed.success) return refuse("That change couldn’t be read. Reload the page and try again.", 400);
    const wanted = parsed.data;
    if ("settings" in wanted) {
      await saveSettings(supabase, userId, wanted.settings);
      return { again: false };
    }
    if ("system" in wanted) {
      const { error } = await supabase.rpc("set_recurring_system", { p_budget: budgetId, p_system: wanted.system });
      if (error?.code === "42501") return refuse("Only an owner or editor can change this.", 403);
      if (error) throw error;
      return { again: false };
    }
    const row = supabase.from("recurring_charges");
    const { data, error } = await ("choice" in wanted ? row.update({ choice: wanted.choice }).eq("id", wanted.charge).eq("budget_account_id", budgetId).select("id") : row.select("id").eq("id", wanted.charge).eq("budget_account_id", budgetId));
    if (error) throw error;
    if (!data.length) return refuse("You can’t change this one. It may be gone, or you may only be able to view this budget.", 403);
    if ("choice" in wanted) return { again: wanted.choice !== "hide" };
    await saveOwn(supabase, userId, wanted.charge, wanted.alert, wanted.on);
    return { again: false };
  });
}
