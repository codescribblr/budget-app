import { NextResponse } from "next/server";
import { z } from "zod";
import { cents } from "@/lib/new-look";
import { answersSchema, buildRecords, setupProblem } from "@/lib/setup/payload";
import { daysBetween, isDate } from "@/lib/setup/schedule";
import { fail, setupFailure, setupWriter, yearlyEnvelopesEnabled } from "@/lib/setup/server";

const input = z.object({
  budgetId: z.number(), operationId: z.string().uuid(), today: z.string().refine(isDate), answers: answersSchema,
  expected: z.object({ planned: z.number(), funded: z.number() }),
});
/** Creates the whole budget in one transaction from answers the person has reviewed. */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const writer = await setupWriter(body);
    if (writer.error) return writer.error;
    const parsed = input.safeParse(body);
    if (!parsed.success) return fail("Your setup could not be read. Go back a step and try again.", 400);
    const { answers, operationId, today, expected } = parsed.data, { supabase, budgetId } = writer;
    if (Math.abs(daysBetween(today, new Date().toISOString().slice(0, 10))) > 1) return fail("Your device’s date looks wrong. Check it and try again.", 400);
    const options = { yearlyEnvelopes: await yearlyEnvelopesEnabled(supabase, budgetId) };
    const problem = setupProblem(answers, today, options);
    if (problem) return fail(problem, 400);
    const { plan, funding, records } = buildRecords(answers, today, options);
    // The figures created must be the figures that were on screen.
    if (cents(plan.planned) !== cents(expected.planned) || cents(funding.total) !== cents(expected.funded))
      return fail("Some amounts changed since you reviewed them. Look them over once more.", 409, "PLAN_CHANGED");
    const { data, error } = await supabase.rpc("complete_budget_setup", { p_budget_id: budgetId, p_operation_id: operationId, p_plan: records });
    if (error) {
      if (error.code === "42501") return fail("You can view this budget but not change it.", 403);
      if (["22023", "22P02", "22003", "23502", "23514", "23505"].includes(error.code)) return fail(error.code === "22023" ? error.message : "Check your names and amounts, then try again.", 400);
      throw error;
    }
    if (data.status === "conflict") return fail(data.error, 409, "NOT_EMPTY");
    // Admin reports count finished setups from this older setting. Losing it never affects the budget.
    const marked = await supabase.from("settings").upsert({ user_id: writer.user.id, account_id: budgetId, key: "budget_wizard_completed", value: new Date().toISOString() }, { onConflict: "account_id,user_id,key" });
    if (marked.error) console.error("Setup completion marker:", marked.error.message);
    return NextResponse.json({ result: data.result });
  } catch (error) { return setupFailure(error, "We couldn’t confirm that your budget was created. Try again; it won’t be created twice."); }
}
