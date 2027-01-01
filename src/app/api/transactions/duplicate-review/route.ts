import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { getActiveAccountId } from "@/lib/account-context";
import { checkWriteAccess } from "@/lib/api-helpers";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";
import { findDuplicateGroups } from "@/lib/duplicate-groups";
import { loadDuplicateEntries } from "@/lib/duplicate-review-data";
const changedBudget = () =>
  NextResponse.json(
    { error: "Your active budget changed. Open the finder again." },
    { status: 409 },
  );
export async function GET(request: Request) {
  try {
    const { supabase } = await getAuthenticatedUser();
    const budget = await getActiveAccountId();
    if (
      !budget ||
      budget !== Number(new URL(request.url).searchParams.get("budgetId"))
    )
      return changedBudget();
    const [rows, reviews] = await Promise.all([
      loadDuplicateEntries(supabase, budget),
      fetchAllPages(async (from, to) => {
        const { data, error } = await supabase
          .from("duplicate_group_reviews")
          .select("transaction_ids")
          .eq("budget_account_id", budget)
          .order("id")
          .range(from, to);
        if (error) throw error;
        return (data ?? []).map((row) => row.transaction_ids as number[]);
      }),
    ]);
    return NextResponse.json(findDuplicateGroups(rows, reviews), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Duplicate scan failed", error);
    return NextResponse.json(
      { error: "Could not scan your transactions. Please try again." },
      { status: 500 },
    );
  }
}
const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const decision = z
  .object({
    expectedBudgetId: id,
    operationId: z.uuid(),
    /** They're separate, or some of them are one transaction. */
    action: z.enum(["keep", "merge"]),
    entries: z
      .array(z.object({ id, revision: z.uuid() }).strict())
      .min(2)
      .max(20),
    keep: id.optional(),
    separate: z.array(id).max(18).optional(),
    details: z
      .object({
        description: z.string().trim().min(1).max(10000),
        date: z.iso.date(),
        merchantEntry: id,
        accountEntry: id,
        is_historical: z.boolean(),
        splits: z
          .array(
            z
              .object({
                category_id: id,
                amount: z.number().positive(),
                tag_ids: z.array(id).max(1000).optional(),
              })
              .strict(),
          )
          .max(1000),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(({ action, keep, separate, details }) =>
    action === "merge" ? keep && details : !keep && !separate && !details,
  );
export async function POST(request: Request) {
  try {
    const denied = await checkWriteAccess();
    if (denied) return denied;
    const parsed = decision.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return NextResponse.json(
        {
          error:
            "Nothing was changed. Check the details, or scan again if this page has been open for a while.",
        },
        { status: 400 },
      );
    const { expectedBudgetId, operationId, ...choice } = parsed.data;
    if ((await getActiveAccountId()) !== expectedBudgetId)
      return changedBudget();
    const { supabase } = await getAuthenticatedUser();
    const { data, error } = await supabase.rpc("resolve_duplicate_group", {
      p_budget_id: expectedBudgetId,
      p_operation_id: operationId,
      p_decision: choice,
    });
    if (error?.code === "42501")
      return NextResponse.json(
        { error: "You need edit access to do this." },
        { status: 403 },
      );
    if (["22023", "22007", "22008", "22P02", "23503", "23514"].includes(error?.code ?? ""))
      return NextResponse.json(
        {
          error:
            "Nothing was changed. Check the description, the date, and that the envelopes add up.",
        },
        { status: 400 },
      );
    if (data?.status === "conflict")
      return NextResponse.json(
        {
          error:
            "Nothing was changed. One of these was edited or reviewed somewhere else. Check the latest version before you decide.",
        },
        { status: 409 },
      );
    if (error || data?.status !== "saved")
      throw error ?? new Error("Missing save receipt");
    return NextResponse.json({
      saved: true,
      action: choice.action,
      removed: data.removed,
    });
  } catch (error) {
    console.error("Duplicate review save failed", error);
    return NextResponse.json(
      {
        error:
          "We couldn’t tell if that was saved. Check again. It won’t be saved twice.",
      },
      { status: 500 },
    );
  }
}
