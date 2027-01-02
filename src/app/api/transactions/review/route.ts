import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { getActiveAccountId } from "@/lib/account-context";
import { fetchAllPages, SUPABASE_PAGE_SIZE } from "@/lib/supabase/fetch-all-pages";
import {
  parseReviewFilters,
  summarizeReviewRows,
} from "@/lib/transaction-review";
import { reviewQuery } from "@/lib/transaction-review-query";
import { resolveMerchantDisplayName } from "@/lib/merchant-grouping";
import { placeTags } from "@/lib/split-tags";

const merchantFields =
  "merchant_groups(display_name,global_merchants(display_name,status)), merchant_override:global_merchants!merchant_override_id(display_name,status)";
const names = new Intl.Collator("en-US", { sensitivity: "base", numeric: true });

/** The logo and name somebody chose, or the shared ones once they're reviewed. */
function merchantOf(row: any) {
  const global = row.merchant_groups?.global_merchants;
  const merchant =
    row.merchant_override || (global?.status === "active" ? global : null);
  return {
    merchant,
    name: resolveMerchantDisplayName(
      row.description,
      row.merchant_override?.display_name,
      merchant?.display_name,
      row.merchant_groups?.display_name,
    ),
  };
}

export async function GET(request: NextRequest) {
  let filters;
  try {
    filters = parseReviewFilters(request.nextUrl.searchParams);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid filters" },
      { status: 400 },
    );
  }
  try {
    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId)
      return NextResponse.json({ error: "No budget is open" }, { status: 400 });
    let searchMerchants: { groups: number[]; overrides: number[] } | undefined;
    if (filters.q) {
      const term = filters.q.toLowerCase();
      const [groups, overrides] = await Promise.all([
        fetchAllPages(async (from, to) => {
          const { data, error } = await supabase
            .from("merchant_groups")
            .select("id,display_name,global_merchants(display_name,status)")
            .eq("account_id", accountId)
            .order("id", { ascending: true })
            .range(from, to);
          if (error) throw error;
          return data || [];
        }),
        fetchAllPages(async (from, to) => {
          const { data, error } = await supabase
            .from("global_merchants")
            .select("id")
            .ilike("display_name", `%${filters.q.replace(/[\\%_]/g, "\\$&")}%`)
            .order("id", { ascending: true })
            .range(from, to);
          if (error) throw error;
          return data || [];
        }),
      ]);
      searchMerchants = {
        groups: groups
          .filter(
            (g: any) =>
              (g.display_name || "").toLowerCase().includes(term) ||
              (g.global_merchants?.status === "active" &&
                (g.global_merchants.display_name || "")
                  .toLowerCase()
                  .includes(term)),
          )
          .map((g) => g.id),
        overrides: overrides.map((g) => g.id),
      };
    }
    const fields = `*, merchant_groups(display_name,global_merchants(display_name,logo_url,icon_name,status)), merchant_override:global_merchants!merchant_override_id(display_name,logo_url,icon_name,status), accounts(name), credit_cards(name), transaction_tags(split_id,tags(*)), splits:transaction_splits(*,categories(name))`;
    const sort = filters.sort;
    const list = reviewQuery(
      supabase,
      accountId,
      filters,
      fields,
      true,
      searchMerchants,
    )
      .order(
        sort === "added"
          ? "created_at"
          : sort === "largest" || sort === "smallest"
            ? "total_amount"
            : sort === "description"
              ? "description"
              : "date",
        { ascending: ["oldest", "smallest", "description"].includes(sort) },
      )
      .order("id", { ascending: false });
    // Only the parts with these envelopes and tags count, so the totals need the parts too.
    const totalFields = [
      "id,total_amount,transaction_type",
      sort === "merchant" && `date,description,${merchantFields}`,
      (filters.categories.length || filters.tags.length) && "splits:transaction_splits(id,category_id,amount)",
      filters.tags.length && "transaction_tags(split_id,tags(id))",
    ]
      .filter(Boolean)
      .join(",");
    const offset = (filters.page - 1) * filters.pageSize;
    const readAmounts = async (from: number): Promise<any[]> => {
      const { data, error } = await reviewQuery(
        supabase,
        accountId,
        filters,
        totalFields,
        false,
        searchMerchants,
      )
        .order("id", { ascending: true })
        .range(from, from + SUPABASE_PAGE_SIZE - 1);
      if (error) throw error;
      return data || [];
    };
    const [page, totals] = await Promise.all([
      sort === "merchant" ? null : list.range(offset, offset + filters.pageSize - 1),
      readAmounts(0),
    ]);
    if (page?.error) throw page.error;
    // Use the page count only to schedule reads. Keep the stable ID order and
    // continue to the first short page even if new rows arrived after the count.
    let more = totals.length === SUPABASE_PAGE_SIZE;
    while (more) {
      const remaining = Math.ceil(((page?.count ?? 0) - totals.length) / SUPABASE_PAGE_SIZE);
      const width = Math.max(1, Math.min(3, remaining));
      const pages = await Promise.all(
        Array.from({ length: width }, (_, i) => readAmounts(totals.length + i * SUPABASE_PAGE_SIZE)),
      );
      for (const rows of pages) {
        totals.push(...rows);
        if (rows.length < SUPABASE_PAGE_SIZE) {
          more = false;
          break;
        }
      }
    }
    // A merchant's shown name comes from several places, so put every match in order
    // here and then load the page. Newest first within a merchant.
    const merchantPage = async () => {
      const ids = totals
        .map((row) => ({ id: row.id, date: row.date, name: merchantOf(row).name }))
        .sort(
          (a, b) =>
            names.compare(a.name, b.name) ||
            b.date.localeCompare(a.date) ||
            b.id - a.id,
        )
        .slice(offset, offset + filters.pageSize)
        .map((row) => row.id);
      if (!ids.length) return { data: [], error: null, count: null };
      const page = await supabase
        .from("transactions")
        .select(fields)
        .eq("budget_account_id", accountId)
        .in("id", ids);
      return {
        ...page,
        data: page.data?.sort(
          (a: any, b: any) => ids.indexOf(a.id) - ids.indexOf(b.id),
        ),
      };
    };
    const result = page ?? await merchantPage();
    if (result.error) throw result.error;
    const transactions = (result.data || []).map((row: any) => {
      const { merchant, name } = merchantOf(row);
      return {
        id: row.id,
        revision: row.revision,
        date: row.date,
        description: row.description,
        total_amount: Number(row.total_amount),
        transaction_type: row.transaction_type || "expense",
        merchant_group_id: row.merchant_group_id,
        merchant_override_id: row.merchant_override_id,
        merchant_name: name,
        merchant_logo_url: merchant?.logo_url,
        merchant_icon_name: merchant?.icon_name,
        account_id: row.account_id,
        credit_card_id: row.credit_card_id,
        account_name: row.accounts?.name,
        credit_card_name: row.credit_cards?.name,
        is_historical: !!row.is_historical,
        created_at: row.created_at,
        updated_at: row.updated_at,
        ...placeTags(
          row.transaction_tags,
          (row.splits || []).map((s: any) => ({
            ...s,
            amount: Number(s.amount),
            category_name: s.categories?.name || "Unknown envelope",
          })),
        ),
      };
    });
    const summary = summarizeReviewRows(
      filters.tags.length || filters.categories.length
        ? totals.map((row) => ({ ...row, ...placeTags(row.transaction_tags, row.splits) }))
        : totals,
      filters,
    );
    const total = totals.length;
    return NextResponse.json({
      transactions,
      total,
      page: filters.page,
      totalPages: Math.ceil(total / filters.pageSize),
      summary,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized")
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Unable to load transaction review:", error);
    return NextResponse.json(
      { error: "Could not load transactions. Please try again." },
      { status: 500 },
    );
  }
}
