import { NextResponse } from "next/server";
import { z } from "zod";
import { answersSchema } from "@/lib/setup/payload";
import { fail, loadSetup, setupFailure, setupWriter } from "@/lib/setup/server";

const steps = z.string().regex(/^[a-z-]{1,30}$/);
const update = z.object({
  budgetId: z.number(), status: z.enum(["draft", "guided", "skipped"]).optional(), step: steps.nullable().optional(), answers: answersSchema.optional(),
  milestones: z.object({ tour: z.literal(true), dismissed: z.literal(true) }).partial().optional(),
});

export async function GET() {
  try {
    const state = await loadSetup();
    if (!state) return fail("Choose a budget first.", 400);
    return NextResponse.json(state, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return setupFailure(error, "Setup could not be loaded. Try again."); }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const writer = await setupWriter(body);
    if (writer.error) return writer.error;
    const parsed = update.safeParse(body);
    if (!parsed.success) return fail("That change could not be read. Try again.", 400);
    const { supabase, user, budgetId } = writer, { status, step, answers, milestones } = parsed.data;
    const { data: current, error: readError } = await supabase.from("budget_setups").select("status,milestones").eq("account_id", budgetId).maybeSingle();
    if (readError) throw readError;
    // A finished setup keeps its record; only the tour and first-month card still change.
    if (current?.status === "complete" && (status || answers || step !== undefined)) return fail("This budget is already set up.", 409, "SETUP_COMPLETE");
    const now = new Date().toISOString();
    const { error } = await supabase.from("budget_setups").upsert({
      account_id: budgetId, user_id: user.id, updated_at: now,
      ...(status ? { status } : {}), ...(step !== undefined ? { step } : {}), ...(answers ? { answers } : {}),
      ...(milestones ? { milestones: { ...(current?.milestones ?? {}), ...Object.fromEntries(Object.keys(milestones).map((key) => [key, now])) } } : {}),
    }, { onConflict: "account_id" });
    if (error) throw error;
    return NextResponse.json({ saved: true });
  } catch (error) { return setupFailure(error, "Your answers could not be saved. They’re still on this screen."); }
}
