import { NextResponse } from "next/server";
import { z } from "zod";
import { CHANGE_LIMIT, changePrompt, readChanges } from "@/lib/setup/ai";
import { answersSchema } from "@/lib/setup/payload";
import { buildPlan } from "@/lib/setup/plan";
import { isDate } from "@/lib/setup/schedule";
import { askSetupModel, fail, setupFailure, setupWriter, yearlyEnvelopesEnabled } from "@/lib/setup/server";

const input = z.object({ budgetId: z.number(), today: z.string().refine(isDate), request: z.string().trim().min(3).max(CHANGE_LIMIT), answers: answersSchema });
/** Turns "make groceries 500" into a proposed change. The person accepts it before the plan moves. */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const writer = await setupWriter(body);
    if (writer.error) return writer.error;
    const parsed = input.safeParse(body);
    if (!parsed.success) return fail("Say what you’d like to change in a sentence.", 400);
    const plan = buildPlan(parsed.data.answers, parsed.data.today, { yearlyEnvelopes: await yearlyEnvelopesEnabled(writer.supabase, writer.budgetId) });
    const result = await askSetupModel(writer.user.id, writer.budgetId, "adjust", changePrompt(parsed.data.request, plan), (value) => readChanges(value, plan));
    return result.error ?? NextResponse.json(result.value);
  } catch (error) { return setupFailure(error, "That change could not be worked out. Try again."); }
}
