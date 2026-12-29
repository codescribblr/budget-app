import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { getActiveAccountId } from "@/lib/account-context";
import { checkWriteAccess } from "@/lib/api-helpers";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";
import { scanDuplicates } from "@/lib/duplicate-review";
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
    return NextResponse.json(scanDuplicates(rows, reviews), {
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
const record = z.object({ id, revision: z.uuid() });
const decision = z.object({
  expectedBudgetId: id,
  operationId: z.uuid(),
  action: z.enum(["both", "remove", "merge"]),
  details: z
    .object({
      description: z.string().trim().min(1).max(10000),
      date: z.iso.date(),
      merchantEntry: id,
      is_historical: z.boolean(),
      splits: z
        .array(
          z.object({
            category_id: id,
            amount: z.number().positive(),
            tag_ids: z.array(id).max(1000).optional(),
          }),
        )
        .max(1000),
    })
    .strict()
    .optional(),
  keep: record,
  other: record,
});
export async function POST(request: Request) {
  try {
    const denied = await checkWriteAccess();
    if (denied) return denied;
    const parsed = decision.safeParse(await request.json().catch(() => null));
    if (!parsed.success || parsed.data.keep.id === parsed.data.other.id)
      return NextResponse.json(
        { error: "Select two different entries." },
        { status: 400 },
      );
    const { expectedBudgetId, operationId, action, keep, other, details } =
      parsed.data;
    if ((await getActiveAccountId()) !== expectedBudgetId)
      return changedBudget();
    const { supabase } = await getAuthenticatedUser();
    if ((action === "merge") !== Boolean(details))
      return NextResponse.json(
        { error: "Check the merge details." },
        { status: 400 },
      );
    const { data, error } = await supabase.rpc(
      action === "merge" ? "merge_duplicate_pair" : "resolve_duplicate_pair",
      {
        p_budget_id: expectedBudgetId,
        p_operation_id: operationId,
        ...(action === "merge" ? { p_details: details } : { p_action: action }),
        p_keep: keep.id,
        p_keep_revision: keep.revision,
        p_other: other.id,
        p_other_revision: other.revision,
      },
    );
    if (error?.code === "42501")
      return NextResponse.json(
        { error: "You need edit access to resolve this pair." },
        { status: 403 },
      );
    if (
      action === "merge" &&
      ["22023", "22007", "22008", "22P02"].includes(error?.code ?? "")
    )
      return NextResponse.json(
        { error: "Check the description, date and envelope split totals." },
        { status: 400 },
      );
    if (error?.code === "22023" || data?.status === "conflict")
      return NextResponse.json(
        {
          error:
            "This pair changed or was reviewed elsewhere. Scan again for current matches.",
        },
        { status: 409 },
      );
    if (error || data?.status !== "saved")
      throw error ?? new Error("Missing save receipt");
    return NextResponse.json({
      saved: true,
      action,
      ...(details
        ? { description: details.description, date: details.date }
        : {}),
    });
  } catch (error) {
    console.error("Duplicate review save failed", error);
    return NextResponse.json(
      {
        error:
          "Could not confirm your decision. Retry to check the same change.",
      },
      { status: 500 },
    );
  }
}
