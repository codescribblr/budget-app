import { NextResponse } from "next/server";
import { getActiveAccountId, getUserAccounts } from "@/lib/account-context";
import type { MoveResult } from "@/lib/account-moves";
import type { KnownRecord, OtherRecords } from "@/lib/same-account";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getAuthenticatedUser } from "@/lib/supabase-queries";

const tables = { cash: "accounts", cards: "credit_cards", loans: "loans", assets: "non_cash_assets" } as const;

/** The accounts and cards that moved out of a budget, to one this person can't open. Which one that is and what they're called there is none of their business. */
async function movedAway(from: number, known: number[]): Promise<OtherRecords["away"]> {
  const db = createServiceRoleClient();
  const { data: moves, error } = await db.from("account_moves").select("result").eq("from_budget", from).is("undone_at", null).overrideTypes<{ result: MoveResult }[], { merge: false }>();
  if (error) throw error;
  const found = await Promise.all((["accounts", "cards"] as const).map(async (what) => {
    const ids = moves.flatMap(({ result }) => result.moved[what].map(({ id }) => id));
    if (!ids.length) return [];
    const { data, error } = await db.from(what === "cards" ? tables.cards : tables.cash).select(what === "cards" ? "account_id" : "account_id, type:account_type").in("id", ids).overrideTypes<{ account_id: number; type?: string }[], { merge: false }>();
    if (error) throw error;
    return data.filter(({ account_id }) => account_id !== from && !known.includes(account_id)).map(({ type }) => ({ kind: what === "cards" ? "cards" as const : "cash" as const, type }));
  }));
  return found.flat();
}

/** The names of what's in this person's other budgets, so a form can say when they're adding something they already have. */
export async function GET() {
  try {
    const { supabase } = await getAuthenticatedUser();
    const [open, budgets] = await Promise.all([getActiveAccountId(), getUserAccounts()]);
    const others = budgets.filter(({ accountId }) => accountId !== open);
    const away = open ? await movedAway(open, others.map(({ accountId }) => accountId)) : [];
    if (!others.length) return NextResponse.json({ records: [], away } satisfies OtherRecords);
    const names = new Map(others.map(({ accountId, accountName }) => [accountId, accountName]));
    const found = await Promise.all((Object.keys(tables) as (keyof typeof tables)[]).map(async (kind): Promise<KnownRecord[]> => {
      const { data, error } = await supabase.from(tables[kind]).select(kind === "cash" ? "id, name, account_id, type:account_type" : "id, name, account_id").in("account_id", [...names.keys()])
        .overrideTypes<{ id: number; name: string; account_id: number; type?: string }[], { merge: false }>();
      if (error) throw error;
      return data.map(({ id, name, account_id, type }) => ({ kind, id, name, type, budget: { id: account_id, name: names.get(account_id)! } }));
    }));
    return NextResponse.json({ records: found.flat(), away } satisfies OtherRecords);
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Error looking for the same account in other budgets:", error);
    return NextResponse.json({ error: "Couldn’t check your other budgets" }, { status: 500 });
  }
}
