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
  merchant_groups: { display_name: string } | null;
  override: { display_name: string } | null;
  splits: {
    category_id: number;
    amount: number;
    categories: { name: string } | null;
  }[];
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
          account_id,credit_card_id,accounts(name),credit_cards(name),merchant_groups(display_name),override:global_merchants!merchant_override_id(display_name),splits:transaction_splits(category_id,amount,categories(name)),
          transaction_tags(tags(name)),links:imported_transaction_links(imported_transactions(hash,merchant,source_identifier,originalRow:metadata->originalRow))`,
          )
          .eq("budget_account_id", budget)
          .order("id")
          .range(from, to)
          .returns<DbRow[]>();
        if (error) throw error;
        return (data ?? []).map(
          ({
            merchant_groups,
            override,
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
            splits: splits.map((s) => ({
              category_id: s.category_id,
              amount: Number(s.amount),
              name: s.categories?.name ?? "Unknown envelope",
            })),
            merchant:
              override?.display_name ??
              merchant_groups?.display_name ??
              "No assigned merchant",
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
  action: z.enum(["both", "remove", "merge"]),
  details: z
    .object({
      description: z.string().trim().min(1).max(10000),
      date: z.iso.date(),
      merchantEntry: id,
      is_historical: z.boolean(),
      splits: z
        .array(z.object({ category_id: id, amount: z.number().positive() }))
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
