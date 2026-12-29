import { getUserAccounts } from "./account-context";
import { getAuthenticatedUser } from "./supabase-queries";

export type CountedIn = "netWorth" | "retirement";
export type CountedBudget = Awaited<ReturnType<typeof getUserAccounts>>[number] & Record<CountedIn, boolean>;

/** Every budget this person can open, and whether each one counts for them. Owned ones do until they say otherwise, shared ones don't. */
export async function budgetsWithCounting(): Promise<CountedBudget[]> {
  const { supabase, user } = await getAuthenticatedUser();
  const [budgets, { data: choices, error }] = await Promise.all([
    getUserAccounts(),
    supabase.from("budget_counting").select("account_id, net_worth, retirement").eq("user_id", user.id),
  ]);
  if (error) throw error;
  const chosen = new Map(choices.map((choice) => [Number(choice.account_id), choice]));
  return budgets.map((budget) => {
    const choice = chosen.get(budget.accountId);
    return { ...budget, netWorth: choice?.net_worth ?? budget.isOwner, retirement: choice?.retirement ?? budget.isOwner };
  });
}

/** With one budget there's nothing to choose, so it always counts. */
export const thatCount = <T extends Record<CountedIn, boolean>>(budgets: T[], where: CountedIn): T[] =>
  budgets.length > 1 ? budgets.filter((budget) => budget[where]) : budgets;

export async function chooseWhatCounts(budgetId: number, where: CountedIn, counts: boolean): Promise<void> {
  const { supabase, user } = await getAuthenticatedUser();
  // Only the named switch is written, so the other one keeps its value or its default.
  const { error } = await supabase.from("budget_counting").upsert(
    { user_id: user.id, account_id: budgetId, [where === "netWorth" ? "net_worth" : "retirement"]: counts, updated_at: new Date().toISOString() },
    { onConflict: "user_id,account_id" },
  );
  if (error) throw error;
}
