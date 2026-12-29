import type { Item } from "./plaid/provider";
import type { KnownRecord } from "./same-account";
import { createServiceRoleClient } from "./supabase/server";

/**
 * Adds the bank and last digits to the records a bank connection keeps up to date. Only the server can
 * read connections, so pass records from budgets this person can open and nothing else.
 */
export async function withBanks(records: KnownRecord[]): Promise<KnownRecord[]> {
  const budgetIds = [...new Set(records.map(({ budget }) => budget.id))];
  if (!budgetIds.length) return records;
  const { data, error } = await createServiceRoleClient().from("plaid_items").select("account_id, institution_id, mappings").in("account_id", budgetIds).neq("lifecycle", "disconnected");
  if (error) throw error;
  const banks = new Map<string, KnownRecord["bank"]>();
  for (const item of data as Pick<Item, "account_id" | "institution_id" | "mappings">[])
    for (const { target, mask, kind } of item.mappings)
      if (target && mask) banks.set(`${item.account_id}:${kind === "credit_card" ? "cards" : "cash"}:${target}`, { id: item.institution_id, digits: mask });
  return records.map((record) => {
    const bank = banks.get(`${record.budget.id}:${record.kind}:${record.id}`);
    return bank ? { ...record, bank } : record;
  });
}
