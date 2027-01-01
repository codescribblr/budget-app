import type { SupabaseClient } from "@supabase/supabase-js";

export interface UsualEnvelope {
  categoryId: number;
  times: number;
}
export interface UsualEnvelopes {
  envelopes: UsualEnvelope[];
  /** How many of this merchant's transactions had an envelope. */
  outOf: number;
}

/** The envelopes used most for these transactions. One transaction counts once per envelope. */
export function usualEnvelopes(
  rows: { splits: { category_id: number }[] | null }[],
): UsualEnvelopes {
  const times = new Map<number, number>();
  let outOf = 0;
  for (const row of rows) {
    const used = new Set(row.splits?.map((split) => split.category_id));
    if (used.size) outOf += 1;
    for (const id of used) times.set(id, (times.get(id) ?? 0) + 1);
  }
  return {
    envelopes: [...times]
      .map(([categoryId, count]) => ({ categoryId, times: count }))
      .sort((a, b) => b.times - a.times || a.categoryId - b.categoryId)
      .slice(0, 3),
    outOf,
  };
}

/** Where this budget put the same merchant's money in the year before a transaction. */
export async function loadUsualEnvelopes(
  supabase: SupabaseClient,
  budgetId: number,
  transactionId: number,
): Promise<UsualEnvelopes | null> {
  const { data: transaction, error } = await supabase
    .from("transactions")
    .select("date,description,transaction_type,merchant_group_id,merchant_override_id")
    .eq("budget_account_id", budgetId)
    .eq("id", transactionId)
    .maybeSingle();
  if (error) throw error;
  if (!transaction) return null;
  const since = new Date(`${transaction.date}T00:00:00Z`);
  since.setUTCFullYear(since.getUTCFullYear() - 1);
  let query = supabase
    .from("transactions")
    .select("id,splits:transaction_splits(category_id)")
    .eq("budget_account_id", budgetId)
    .eq("transaction_type", transaction.transaction_type)
    .neq("id", transactionId)
    .gte("date", since.toISOString().slice(0, 10));
  if (transaction.merchant_override_id)
    query = query.eq("merchant_override_id", transaction.merchant_override_id);
  else if (transaction.merchant_group_id)
    query = query.eq("merchant_group_id", transaction.merchant_group_id);
  else
    query = query.ilike(
      "description",
      transaction.description.replace(/[\\%_]/g, "\\$&"),
    );
  const { data, error: failed } = await query
    .order("date", { ascending: false })
    .order("id", { ascending: false })
    .limit(200);
  if (failed) throw failed;
  return usualEnvelopes(data ?? []);
}
