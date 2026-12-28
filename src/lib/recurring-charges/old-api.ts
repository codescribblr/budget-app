import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { chargesOf, isShown, systemOf } from "./store";
import type { Rhythm } from "./types";

/**
 * The old system's addresses keep working for a budget that moved: reading gives
 * the new items in the old shape, and changing anything is refused.
 */
const retired = "This budget finds its subscriptions and bills by itself now. Change them under Subscriptions & bills.";

/** Null means the budget hasn't moved, so go ahead. */
export async function refuseIfMoved(budgetId: number): Promise<NextResponse | null> {
  return (await systemOf(createServiceRoleClient(), budgetId)) === "new" ? NextResponse.json({ error: retired }, { status: 409 }) : null;
}

export const oldFrequency: Record<Rhythm, { frequency: string; interval: number }> = {
  weekly: { frequency: "weekly", interval: 1 },
  "every-2-weeks": { frequency: "biweekly", interval: 1 },
  monthly: { frequency: "monthly", interval: 1 },
  "every-2-months": { frequency: "bimonthly", interval: 1 },
  quarterly: { frequency: "quarterly", interval: 1 },
  "twice-a-year": { frequency: "monthly", interval: 6 },
  yearly: { frequency: "yearly", interval: 1 },
};

/** Null for a budget that hasn't moved. */
export async function inOldShape(budgetId: number, filters?: URLSearchParams) {
  const db = createServiceRoleClient();
  const charges = await chargesOf(db, budgetId, new Date().toISOString().slice(0, 10));
  if (!charges) return null;
  const { data: envelopes, error } = await db.from("categories").select("id,name").eq("account_id", budgetId);
  if (error) throw error;
  const envelopeId = new Map(envelopes.map(({ id, name }) => [name as string, id as number]));
  const matches = (name: string, value: unknown) => !filters?.has(name) || filters.get(name) === String(value);
  return charges
    .filter(isShown)
    .map((charge) => ({
      id: Number(charge.key),
      budget_account_id: budgetId,
      merchant_name: charge.name,
      ...oldFrequency[charge.rhythm],
      expected_amount: charge.expectedCents / 100,
      is_amount_variable: charge.price === "varies",
      transaction_type: "expense" as const,
      category_id: envelopeId.get(charge.envelope ?? "") ?? null,
      is_active: charge.status === "active",
      is_confirmed: charge.status !== "unsure",
      detection_method: "automatic",
      occurrence_count: charge.purchases.length,
      last_occurrence_date: charge.purchases.at(-1)!.date,
      next_expected_date: charge.nextDate,
    }))
    .filter((item) => matches("isActive", item.is_active) && matches("isConfirmed", item.is_confirmed) && matches("categoryId", item.category_id))
    .sort((a, b) => (a.next_expected_date ?? "9").localeCompare(b.next_expected_date ?? "9"));
}
