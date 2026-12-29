import { createServiceRoleClient } from "@/lib/supabase/server";

/** "Rentals: Low envelope" for somebody with more than one budget. With one, the title says enough. */
export async function alertTitle({ user_id, title, budget_account_id }: { user_id: string; title: string; budget_account_id: number | null }): Promise<string> {
  if (!budget_account_id) return title;
  const db = createServiceRoleClient();
  const [owned, shared] = await Promise.all([
    db.from("budget_accounts").select("id,name").eq("owner_id", user_id).is("deleted_at", null),
    db.from("account_users").select("budget:budget_accounts!inner(id,name,deleted_at)").eq("user_id", user_id).eq("status", "active").is("budget_accounts.deleted_at", null),
  ]);
  // The alert matters more than the name in front of it.
  if (owned.error || shared.error) return title;
  const budgets = new Map([...owned.data, ...(shared.data as unknown as { budget: { id: number; name: string } }[]).map(({ budget }) => budget)].map(({ id, name }) => [id, name]));
  return budgets.size > 1 && budgets.has(budget_account_id) ? `${budgets.get(budget_account_id)}: ${title}` : title;
}
