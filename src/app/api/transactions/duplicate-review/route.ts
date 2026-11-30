import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { getActiveAccountId } from "@/lib/account-context";
import { checkWriteAccess } from "@/lib/api-helpers";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";
import {
  scanDuplicates,
  type ScanEntry,
  type ImportEvidence,
} from "@/lib/duplicate-review";
import { money } from "@/lib/new-look";

type DbRow = Pick<
  ScanEntry,
  | "id"
  | "created_at"
  | "revision"
  | "date"
  | "description"
  | "transaction_type"
  | "total_amount"
  | "is_historical"
  | "merchant_group_id"
  | "merchant_override_id"
  | "account_id"
  | "credit_card_id"
> & {
  accounts: { name: string } | null;
  credit_cards: { name: string } | null;
  splits: { amount: number; categories: { name: string } | null }[];
  transaction_tags: { tags: { name: string } | null }[];
  links: { imported_transactions: ImportEvidence | null }[];
};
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
      fetchAllPages(async (from, to) => {
        const { data, error } = await supabase
          .from("transactions")
          .select(
            `
          id,revision,created_at,date,description,total_amount,transaction_type,is_historical,merchant_group_id,merchant_override_id,
          account_id,credit_card_id,accounts(name),credit_cards(name),splits:transaction_splits(amount,categories(name)),
          transaction_tags(tags(name)),links:imported_transaction_links(imported_transactions(hash,merchant,source_identifier,originalRow:metadata->originalRow))`,
          )
          .eq("budget_account_id", budget)
          .order("id")
          .range(from, to)
          .returns<DbRow[]>();
        if (error) throw error;
        return (data ?? []).map(
          ({
            accounts,
            credit_cards,
            splits,
            transaction_tags,
            links,
            ...row
          }): ScanEntry => ({
            ...row,
            account: accounts?.name ?? credit_cards?.name ?? "Unassigned",
            total_amount: Number(row.total_amount),
            envelopes: splits.map(
              (s) =>
                `${s.categories?.name ?? "Unknown envelope"} · ${money(Number(s.amount))}`,
            ),
            sources: [
              ...new Set(
                links.flatMap((l) =>
                  l.imported_transactions?.source_identifier
                    ? [l.imported_transactions.source_identifier]
                    : [],
                ),
              ),
            ],
            tags: transaction_tags.flatMap((t) =>
              t.tags ? [t.tags.name] : [],
            ),
            imports: links.flatMap((l) =>
              l.imported_transactions ? [l.imported_transactions] : [],
            ),
          }),
        );
      }),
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
  action: z.enum(["both", "remove"]),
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
    const { expectedBudgetId, operationId, action, keep, other } = parsed.data;
    if ((await getActiveAccountId()) !== expectedBudgetId)
      return changedBudget();
    const { supabase } = await getAuthenticatedUser();
    const { data, error } = await supabase.rpc("resolve_duplicate_pair", {
      p_budget_id: expectedBudgetId,
      p_operation_id: operationId,
      p_action: action,
      p_keep: keep.id,
      p_keep_revision: keep.revision,
      p_other: other.id,
      p_other_revision: other.revision,
    });
    if (error?.code === "42501")
      return NextResponse.json(
        { error: "You need edit access to resolve this pair." },
        { status: 403 },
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
    return NextResponse.json({ saved: true, action });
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
