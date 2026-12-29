import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveAccountId } from "@/lib/account-context";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { checkWriteAccess } from "@/lib/api-helpers";
import { loadDuplicateEntries } from "@/lib/duplicate-review-data";
import { queuedDuplicateMatches, type ScanEntry } from "@/lib/duplicate-review";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const changed = () =>
  NextResponse.json(
    {
      error:
        "The budget or transaction changed. Refresh this batch before reviewing again.",
    },
    { status: 409 },
  );
function original(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const budget = await getActiveAccountId(),
      batch = params.get("batchId");
    if (!budget || budget !== Number(params.get("budgetId"))) return changed();
    if (!batch)
      return NextResponse.json({ error: "Choose a batch." }, { status: 400 });
    const { supabase } = await getAuthenticatedUser();
    const rows = await fetchAllPages(async (from, to) => {
      const { data, error } = await supabase
        .from("queued_imports")
        .select(
          "id,revision,transaction_date,description,amount,transaction_type,merchant,target_account_id,target_credit_card_id,is_historical,original_data,hash,duplicate_review_exclusions,category_review",
        )
        .eq("account_id", budget)
        .eq("source_batch_id", batch)
        .in("status", ["reviewing", "pending", "approved"])
        .order("id")
        .range(from, to);
      if (error) throw error;
      return data ?? [];
    });
    const queue = rows.flatMap((row) => {
      const raw = original(row.original_data);
      if (
        raw.isDuplicate === true ||
        raw.duplicateType ||
        row.category_review?.forceImport ||
        (!row.target_account_id && !row.target_credit_card_id) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.transaction_date) ||
        !Number.isFinite(Date.parse(row.transaction_date))
      )
        return [];
      const entry: ScanEntry & { ignored: number[] } = {
        id: row.id,
        revision: row.revision,
        date: row.transaction_date,
        created_at: "",
        description: row.description,
        total_amount: Number(row.amount),
        transaction_type: row.transaction_type,
        is_historical: row.is_historical,
        account_id: row.target_account_id,
        credit_card_id: row.target_credit_card_id,
        account: "",
        merchant_group_id: null,
        merchant_override_id: null,
        envelopes: [],
        sources: [],
        tags: [],
        imports: [
          {
            hash: row.hash,
            source_identifier: "Automatic Import - Batch " + batch,
            merchant: row.merchant,
            originalRow: raw,
          },
        ],
        ignored: row.duplicate_review_exclusions ?? [],
      };
      return [entry];
    });
    if (!queue.length) return NextResponse.json({});
    const dates = queue.map((q) => q.date).sort();
    const offset = (date: string, days: number) =>
      new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
    const ledger = await loadDuplicateEntries(supabase, budget, {
      start: offset(dates[0], -5),
      end: offset(dates[dates.length - 1], 5),
    });
    return NextResponse.json(queuedDuplicateMatches(queue, ledger), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    console.error("Queued duplicate scan failed", e);
    return NextResponse.json(
      { error: "Could not check for possible duplicates." },
      { status: 500 },
    );
  }
}
const decision = z.object({
  expectedBudgetId: id,
  batchId: z.string().min(1),
  operationId: z.uuid(),
  queueId: id,
  queueRevision: z.uuid(),
  postedId: id,
  postedRevision: z.uuid(),
  action: z.enum(["separate", "skip", "merge"]),
  patch: z
    .object({
      description: z.string().trim().min(1).max(10000),
      date: z.iso.date(),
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
});
export async function POST(req: Request) {
  try {
    const denied = await checkWriteAccess();
    if (denied) return denied;
    const parsed = decision.safeParse(await req.json().catch(() => null));
    if (
      !parsed.success ||
      (parsed.data.action === "merge") !== Boolean(parsed.data.patch)
    )
      return NextResponse.json(
        { error: "Check the duplicate review details." },
        { status: 400 },
      );
    const d = parsed.data;
    if ((await getActiveAccountId()) !== d.expectedBudgetId) return changed();
    const { supabase } = await getAuthenticatedUser();
    const { data, error } = await supabase.rpc("resolve_queued_duplicate", {
      p_budget_id: d.expectedBudgetId,
      p_batch: d.batchId,
      p_operation_id: d.operationId,
      p_action: d.action,
      p_queue: d.queueId,
      p_queue_revision: d.queueRevision,
      p_posted: d.postedId,
      p_posted_revision: d.postedRevision,
      p_patch: d.patch ?? null,
    });
    if (data?.status === "conflict") return changed();
    if (error?.code === "42501")
      return NextResponse.json(
        { error: "Edit access is needed to review duplicates." },
        { status: 403 },
      );
    if (error && ["22023", "22007", "22008", "23514"].includes(error.code))
      return NextResponse.json(
        { error: "Check the date and envelope split amounts." },
        { status: 400 },
      );
    if (error || data?.status !== "saved")
      throw error ?? new Error("Missing duplicate review receipt");
    return NextResponse.json(data);
  } catch (e) {
    console.error("Queued duplicate resolution failed", e);
    return NextResponse.json(
      { error: "Could not confirm the decision. Retry to check its outcome." },
      { status: 500 },
    );
  }
}
