import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveAccountId } from "@/lib/account-context";
import { historyInput, recordId } from "@/lib/import/budget-apps/history-input";
import { fail, setupFailure, setupWriter } from "@/lib/setup/server";
import { getAuthenticatedUser } from "@/lib/supabase-queries";

/** Adds past transactions from another budgeting app. They never change an envelope or an account balance. */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null), writer = await setupWriter(body);
    if (writer.error) return writer.error;
    const parsed = historyInput.safeParse(body);
    if (!parsed.success) return fail("Some of those transactions couldn’t be read. Choose the file again.", 400);
    const { importId, app, rows, last } = parsed.data, { supabase, budgetId } = writer;
    // Moving money between accounts has no merchant to learn.
    const named = rows.map((row, index) => ({ index, row })).filter(({ row }) => !row.splits.every((split) => "system" in split && split.system === "transfer"));
    const groups = new Map<number, number>();
    try {
      // The same few dozen stores fill every batch, so one query answers most of them after the first.
      const { data: known } = await supabase.from("merchant_mappings").select("pattern,merchant_group_id").eq("account_id", budgetId).in("pattern", [...new Set(named.map(({ row }) => row.description))]).not("merchant_group_id", "is", null);
      const found = new Map((known ?? []).map((entry) => [entry.pattern as string, entry.merchant_group_id as number])), fresh = named.filter(({ row }) => !found.has(row.description));
      if (fresh.length) {
        const { resolveMerchantGroupIdsForImport } = await import("@/lib/db/merchant-groups");
        (await resolveMerchantGroupIdsForImport(fresh.map(({ row }) => row.description))).forEach((group, at) => { found.set(fresh[at].row.description, group); });
      }
      for (const { index, row } of named) { const group = found.get(row.description); if (group) groups.set(index, group); }
    }
    // Merchant names are a convenience. History without them is still complete.
    catch (error) { console.error("History merchants:", error instanceof Error ? error.message : "unknown"); }
    const save = () => supabase.rpc("import_budget_history", { p_budget_id: budgetId, p_import_id: importId, p_app: app, p_rows: rows.map((row, index) => ({ ...row, ...(groups.has(index) ? { merchantGroupId: groups.get(index) } : {}) })) });
    let { data, error } = await save();
    // Two people importing the same stores at once can block each other for a moment. Nothing was saved, so go again.
    for (let attempt = 0; error && ["40P01", "40001"].includes(error.code) && attempt < 2; attempt++) ({ data, error } = await save());
    if (error) {
      if (error.code === "42501") return fail("You can view this budget but not change it.", 403);
      if (["22023", "22P02", "22003", "22008", "23502", "23514"].includes(error.code)) return fail(error.code === "22023" ? error.message : "One of those transactions couldn’t be saved. Choose the file again.", 400);
      throw error;
    }
    if (last) await refresh(supabase, budgetId);
    return NextResponse.json(data);
  } catch (error) { return setupFailure(error, "We couldn’t save those transactions. Try again; nothing is added twice."); }
}
/** Earlier imports, or with `transactionId` what the other app said about one transaction. */
export async function GET(request: Request) {
  try {
    const { supabase } = await getAuthenticatedUser(), budgetId = await getActiveAccountId(), wanted = new URL(request.url).searchParams.get("transactionId");
    if (!budgetId) return fail("Choose a budget first.", 400);
    if (wanted === null) {
      const { data, error } = await supabase.rpc("list_budget_history", { p_budget_id: budgetId });
      if (error) throw error;
      return NextResponse.json({ imports: data }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const transactionId = recordId.safeParse(Number(wanted));
    if (!transactionId.success) return fail("Choose a transaction.", 400);
    const { data, error } = await supabase.from("imported_transactions").select("metadata,imported_transaction_links!inner(transaction_id)").eq("account_id", budgetId).like("source_identifier", "history:%").eq("imported_transaction_links.transaction_id", transactionId.data).limit(1);
    if (error) throw error;
    const found = data[0]?.metadata as { app?: string; originalRow?: Record<string, string> } | undefined;
    return NextResponse.json({ app: found?.app ?? null, original: found?.originalRow ?? null }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return setupFailure(error, "Your earlier imports couldn’t be loaded."); }
}
/** Takes back everything one import added. */
export async function DELETE(request: Request) {
  try {
    const body = await request.json().catch(() => null), writer = await setupWriter(body);
    if (writer.error) return writer.error;
    const importId = z.string().uuid().safeParse(body.importId);
    if (!importId.success) return fail("We couldn’t tell which import to undo.", 400);
    const { data, error } = await writer.supabase.rpc("undo_budget_history", { p_budget_id: writer.budgetId, p_import_id: importId.data });
    if (error) { if (error.code === "42501") return fail("You can view this budget but not change it.", 403); throw error; }
    await refresh(writer.supabase, writer.budgetId);
    return NextResponse.json(data);
  } catch (error) { return setupFailure(error, "We couldn’t undo that import. Try again."); }
}
type Supabase = Awaited<ReturnType<typeof getAuthenticatedUser>>["supabase"];
/** Other open tabs show the new history. Missing it only means they need a reload. */
async function refresh(supabase: Supabase, budgetId: number) {
  const { error } = await supabase.rpc("finish_import_refresh", { p_budget_id: budgetId });
  if (error) console.error("History refresh:", error.message);
}
