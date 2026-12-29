import { computeNetWorthBreakdown } from "./net-worth";
import { summarizeWorth, worthItems, type WorthReport, type WorthSnapshot } from "./net-worth-report";
import type { getAuthenticatedUser } from "./supabase-queries";
import { fetchAllPages } from "./supabase/fetch-all-pages";

type Database = Awaited<ReturnType<typeof getAuthenticatedUser>>["supabase"];

/** One budget's net worth today, what's in it, and its saved history. Throws when any part can't be read. */
export async function loadWorth(supabase: Database, budgetId: number): Promise<WorthReport> {
  const [accounts, cards, loans, assets, snapshots] = await Promise.all([
    supabase.from("accounts").select("id, name, balance, include_in_totals, updated_at").eq("account_id", budgetId),
    supabase.from("credit_cards").select("id, name, current_balance, credit_limit, available_credit, updated_at").eq("account_id", budgetId),
    supabase.from("loans").select("id, name, balance, include_in_net_worth, updated_at").eq("account_id", budgetId),
    supabase.from("non_cash_assets").select("id, name, current_value, updated_at").eq("account_id", budgetId),
    fetchAllPages<WorthSnapshot>(async (from, to) => {
      const { data, error } = await supabase
        .from("net_worth_snapshots")
        .select("snapshot_date, net_worth, total_accounts, total_assets, total_credit_cards, total_loans")
        .eq("budget_account_id", budgetId)
        .order("snapshot_date", { ascending: true })
        .range(from, to);
      if (error) throw error;
      return data || [];
    }),
  ]);
  const error = accounts.error || cards.error || loans.error || assets.error;
  if (error) throw error;
  const held = [accounts.data || [], cards.data || [], loans.data || [], assets.data || []] as const;
  const current = computeNetWorthBreakdown(...held);
  return { ...summarizeWorth(current, snapshots), items: worthItems(...held), snapshots };
}
