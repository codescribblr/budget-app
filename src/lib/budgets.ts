import { NextResponse } from "next/server";
import type { DeletedEntry } from "./budget-accounts-cache";
import type { BudgetColor } from "./budget-colors";
import { setupPremiumFeatures } from "./premium-feature-setup";
import { startNewBudget } from "./subscription-access-control";
import { createServiceRoleClient } from "./supabase/server";

/** How long a deleted budget can be brought back. restore_budget in the database checks it too. */
export const RESTORE_DAYS = 30;

export const BUDGET_NAME_MAX = 60;

const problems = {
  limit: ["You’ve reached the number of budgets your plan covers.", 403],
  name: ["You already have a budget with that name. Choose another.", 409],
  copy: ["We couldn’t find the budget to copy from. Reload and try again.", 404],
  gone: ["This budget can’t be brought back anymore.", 404],
  full: ["Five budgets is the most one person can own. Delete one to bring this one back.", 403],
  changed: ["Your budgets changed somewhere else, so nothing was deleted. Check what would go, then try again.", 409],
  plan: ["We couldn’t cancel your Premium plan, so nothing was deleted. Please try again in a few minutes.", 502],
} as const;
export type BudgetProblem = keyof typeof problems;
export function budgetProblem(problem: BudgetProblem) {
  const [error, status] = problems[problem];
  return NextResponse.json({ error, code: problem }, { status });
}

/** The name as it's saved, or null when it can't be one. */
export function budgetName(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim() : "";
  return name && name.length <= BUDGET_NAME_MAX ? name : null;
}

/** The only way the app makes a budget, so the limit and the owner's membership always hold. */
export async function createBudget(
  userId: string,
  name: string,
  { color, copyFrom, skipSetup }: { color?: BudgetColor; copyFrom?: number; skipSetup?: boolean } = {},
): Promise<{ id: number } | { problem: BudgetProblem }> {
  const db = createServiceRoleClient();
  const { data, error } = await db.rpc("create_budget", { p_owner: userId, p_name: name, p_color: color ?? "green", p_copy_from: copyFrom ?? null });
  if (error) throw error;
  if ("problem" in data) return data;
  // The budget is there and works. If this fails, the tool can be switched off and on again in Settings.
  if (copyFrom) await finishCopy(data.id, userId).catch((failed) => console.error("Error finishing a copied budget:", failed));
  else await startNewBudget(userId, data.id);
  if (skipSetup) {
    // Without this, Home opens the setup questions, and skipping them is one click.
    const { error: asked } = await db.from("budget_setups").insert({ account_id: data.id, user_id: userId, status: "skipped" });
    if (asked) console.error("Error skipping setup for a new budget:", asked);
  }
  return data;
}

/** The Income Buffer tool needs its envelope, and envelopes aren't copied. */
async function finishCopy(budgetId: number, userId: string) {
  const db = createServiceRoleClient();
  const { data } = await db.from("user_feature_flags").select("enabled").eq("account_id", budgetId).eq("feature_name", "income_buffer").maybeSingle();
  if (data?.enabled) await setupPremiumFeatures(db, budgetId, userId);
}

export async function restoreBudget(userId: string, budgetId: number): Promise<{ id: number; name: string } | { problem: BudgetProblem }> {
  const { data, error } = await createServiceRoleClient().rpc("restore_budget", { p_owner: userId, p_budget: budgetId });
  if (error) throw error;
  return data;
}

/** How many budgets this person can own: 5 with Premium, 1 without. */
export async function budgetLimit(userId: string): Promise<number> {
  const { data, error } = await createServiceRoleClient().rpc("budget_limit", { p_owner: userId });
  if (error) throw error;
  return data;
}

/** Budgets this person deleted recently enough to bring back, newest first. */
export async function deletedBudgets(userId: string): Promise<DeletedEntry[]> {
  const { data, error } = await createServiceRoleClient()
    .from("budget_accounts")
    .select("id, name, color, deleted_at")
    .eq("owner_id", userId)
    .gt("deleted_at", new Date(Date.now() - RESTORE_DAYS * 86_400_000).toISOString())
    .order("deleted_at", { ascending: false });
  if (error) throw error;
  return data.map(({ id, name, color, deleted_at }) => ({ id, name, color, deletedAt: deleted_at }));
}

/**
 * Deleting a login also ends every deleted budget that could still come back. `shown` is what the
 * screen told the person they'd lose. False when it left one out.
 */
export async function sawEverythingGo(userId: string, shown: unknown): Promise<boolean> {
  const ids: unknown[] = Array.isArray(shown) ? shown : [];
  return (await deletedBudgets(userId)).every(({ id }) => ids.includes(id));
}
