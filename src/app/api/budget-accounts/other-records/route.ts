import { NextResponse } from "next/server";
import { getActiveAccountId, getUserAccounts } from "@/lib/account-context";
import type { KnownRecord } from "@/lib/same-account";
import { getAuthenticatedUser } from "@/lib/supabase-queries";

const tables = { cash: "accounts", cards: "credit_cards", loans: "loans", assets: "non_cash_assets" } as const;

/** The names of what's in this person's other budgets, so a form can say when they're adding something they already have. */
export async function GET() {
  try {
    const { supabase } = await getAuthenticatedUser();
    const [open, budgets] = await Promise.all([getActiveAccountId(), getUserAccounts()]);
    const others = budgets.filter(({ accountId }) => accountId !== open);
    if (!others.length) return NextResponse.json([]);
    const names = new Map(others.map(({ accountId, accountName }) => [accountId, accountName]));
    const found = await Promise.all((Object.keys(tables) as (keyof typeof tables)[]).map(async (kind): Promise<KnownRecord[]> => {
      const { data, error } = await supabase.from(tables[kind]).select(kind === "cash" ? "id, name, account_id, type:account_type" : "id, name, account_id").in("account_id", [...names.keys()])
        .overrideTypes<{ id: number; name: string; account_id: number; type?: string }[], { merge: false }>();
      if (error) throw error;
      return data.map(({ id, name, account_id, type }) => ({ kind, id, name, type, budget: { id: account_id, name: names.get(account_id)! } }));
    }));
    return NextResponse.json(found.flat());
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Error looking for the same account in other budgets:", error);
    return NextResponse.json({ error: "Couldn’t check your other budgets" }, { status: 500 });
  }
}
