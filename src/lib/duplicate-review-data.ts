import type { getAuthenticatedUser } from "./supabase-queries";
import { fetchAllPages } from "./supabase/fetch-all-pages";
import type { ScanEntry, ImportEvidence } from "./duplicate-review";
import { money } from "./new-look";
import { placeTags, type TagLink } from "./split-tags";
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
    id: number;
    category_id: number;
    amount: number;
    categories: { name: string; is_system: boolean } | null;
  }[];
  transaction_tags: TagLink<{ id: number; name: string }>[];
  links: { imported_transactions: ImportEvidence | null }[];
};
export function loadDuplicateEntries(
  supabase: Awaited<ReturnType<typeof getAuthenticatedUser>>["supabase"],
  budget: number,
  range?: { start: string; end: string },
) {
  return fetchAllPages(async (from, to) => {
    let query = supabase
      .from("transactions")
      .select(
        `
          id,revision,created_at,date,description,total_amount,transaction_type,is_historical,merchant_group_id,merchant_override_id,
          account_id,credit_card_id,accounts(name),credit_cards(name),merchant_groups(display_name),override:global_merchants!merchant_override_id(display_name),splits:transaction_splits(id,category_id,amount,categories(name,is_system)),
          transaction_tags(split_id,tags(id,name)),links:imported_transaction_links(imported_transactions(hash,merchant,source_identifier,import_date,originalRow:metadata->originalRow))`,
      )
      .eq("budget_account_id", budget);
    if (range) query = query.gte("date", range.start).lte("date", range.end);
    const { data, error } = await query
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
        splits: rows,
        transaction_tags,
        links,
        ...row
      }): ScanEntry => {
        const { tags, splits } = placeTags(transaction_tags, rows);
        return {
          ...row,
          account: accounts?.name ?? credit_cards?.name ?? "Unassigned",
          total_amount: Number(row.total_amount),
          splits: splits.map((s) => ({
            category_id: s.category_id,
            amount: Number(s.amount),
            name: s.categories?.name ?? "Unknown envelope",
            tag_ids: s.tags.map((t) => t.id),
          })),
          merchant:
            override?.display_name ??
            merchant_groups?.display_name ??
            "No assigned merchant",
          envelopes: splits.map((s) =>
            [
              s.categories?.name ?? "Unknown envelope",
              money(Number(s.amount)),
              ...s.tags.map((t) => t.name),
            ].join(" · "),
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
          tags: tags.map((t) => t.name),
          system: splits.some((s) => s.categories?.is_system),
          imports: links.flatMap((l) =>
            l.imported_transactions ? [l.imported_transactions] : [],
          ),
        };
      },
    );
  });
}
