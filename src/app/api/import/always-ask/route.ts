import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { getActiveAccountId } from "@/lib/account-context";
import { checkWriteAccess } from "@/lib/api-helpers";

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const changed = () =>
  NextResponse.json(
    { error: "Your active budget changed. Reload before continuing." },
    { status: 409 },
  );
const failed = (error: unknown, message: string) => {
  if (error instanceof Error && error.message === "Unauthorized")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  console.error("Always-ask choices failed", error);
  return NextResponse.json({ error: message }, { status: 500 });
};
/** Merchants that somebody asked to review at every import. */
export async function GET(request: Request) {
  try {
    const budget = Number(new URL(request.url).searchParams.get("budgetId"));
    const { supabase } = await getAuthenticatedUser();
    if (!budget || (await getActiveAccountId()) !== budget) return changed();
    const { data, error } = await supabase
      .from("category_review_preferences")
      .select("merchant_id,revision,global_merchants(display_name)")
      .eq("account_id", budget)
      .eq("always_ask", true)
      .returns<
        {
          merchant_id: number;
          revision: string;
          global_merchants: { display_name: string } | null;
        }[]
      >();
    if (error) throw error;
    return NextResponse.json({
      merchants: data
        .map((row) => ({
          merchantId: row.merchant_id,
          revision: row.revision,
          name: row.global_merchants?.display_name ?? "Unnamed merchant",
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    });
  } catch (error) {
    return failed(error, "Could not load these merchants.");
  }
}
const choice = z
  .object({
    expectedBudgetId: id,
    merchantId: id,
    revision: z.uuid(),
    alwaysAsk: z.boolean(),
  })
  .strict();
export async function POST(request: Request) {
  try {
    const denied = await checkWriteAccess();
    if (denied) return denied;
    const parsed = choice.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return NextResponse.json({ error: "Invalid choice." }, { status: 400 });
    const { expectedBudgetId, merchantId, revision, alwaysAsk } = parsed.data;
    if ((await getActiveAccountId()) !== expectedBudgetId) return changed();
    const { supabase } = await getAuthenticatedUser();
    const { data, error } = await supabase.rpc("save_category_preference", {
      p_budget_id: expectedBudgetId,
      p_merchant_id: merchantId,
      p_revision: revision,
      p_always_ask: alwaysAsk,
    });
    if (error) throw error;
    if (data?.status === "conflict")
      return NextResponse.json(
        { error: "This was changed somewhere else. Here’s the latest." },
        { status: 409 },
      );
    if (data?.status !== "saved") throw new Error("Missing save receipt");
    return NextResponse.json({ revision: data.preference.revision });
  } catch (error) {
    return failed(error, "Could not save this choice. Please try again.");
  }
}
