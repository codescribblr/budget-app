import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllPages } from "./supabase/fetch-all-pages";
import { resolveMerchantDisplayName } from "./merchant-grouping";
import type { ReportTransaction } from "./budget-review";

export interface BudgetReviewRow extends ReportTransaction {
  description: string;
  merchant_name: string;
  account_id: number | null;
  credit_card_id: number | null;
}

export async function loadBudgetReviewRows(
  supabase: SupabaseClient,
  accountId: number,
  start: string | null,
  end: string | null,
) {
  const [categories, rows] = await Promise.all([
    fetchAllPages(async (from, to) => {
      const { data, error } = await supabase
        .from("categories")
        .select(
          "id,name,monthly_amount,current_balance,is_system,is_buffer,is_archived,is_goal,category_type",
        )
        .eq("account_id", accountId)
        .order("id", { ascending: true })
        .range(from, to);
      if (error) throw error;
      return data || [];
    }),
    fetchAllPages(async (from, to) => {
      let query = supabase
        .from("transactions")
        .select(
          "id,date,total_amount,transaction_type,description,account_id,credit_card_id,merchant_group_id,merchant_override_id,merchant_groups(display_name,global_merchants(display_name,status)),merchant_override:global_merchants!merchant_override_id(display_name),splits:transaction_splits(category_id,amount)",
        )
        .eq("budget_account_id", accountId)
        // The server's client can see every budget, so hold linked records to this one.
        .eq("merchant_groups.account_id", accountId);
      if (start) query = query.gte("date", start);
      if (end) query = query.lte("date", end);
      const { data, error } = await query
        .order("id", { ascending: true })
        .range(from, to);
      if (error) throw error;
      return data || [];
    }),
  ]);
  const transactions = rows.map((row: any) => ({
    ...row,
    merchant_name: resolveMerchantDisplayName(
      row.description,
      row.merchant_override?.display_name,
      row.merchant_groups?.global_merchants?.status === "active"
        ? row.merchant_groups.global_merchants.display_name
        : undefined,
      row.merchant_groups?.display_name,
    ),
    splits: row.splits || [],
  })) as BudgetReviewRow[];
  return { categories, transactions };
}
