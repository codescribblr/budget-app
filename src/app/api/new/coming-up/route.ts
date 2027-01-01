import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveAccountId } from "@/lib/account-context";
import { comingUp, type Upcoming } from "@/lib/home-envelopes";
import { chargeChanges } from "@/lib/home-insights";
import { daysBetween } from "@/lib/recurring-charges/schedule";
import { chargesOf, isShown } from "@/lib/recurring-charges/store";
import { overview } from "@/lib/recurring-charges/view";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { createServiceRoleClient } from "@/lib/supabase/server";

// The first look at a long history takes a few seconds. That's why home asks for this on its own.
export const maxDuration = 60;

const scope = z.object({
  accountId: z.coerce.number().int().positive(),
  // The reader's own day. Theirs can only be a day off from the server's.
  today: z.iso.date().refine((day) => Math.abs(daysBetween(day, new Date().toISOString().slice(0, 10))) <= 1),
});

/** Known charges in the next two weeks by envelope, and what changed lately. Empty for a budget still on the old recurring pages. */
export async function GET(request: NextRequest) {
  try {
    const { supabase } = await getAuthenticatedUser();
    const parsed = scope.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json({ error: "Invalid dashboard date." }, { status: 400 });
    const { accountId, today } = parsed.data;
    // This checks they belong to the budget. From here on the server's client reads the charges.
    if ((await getActiveAccountId()) !== accountId) return NextResponse.json({ error: "Your active budget changed." }, { status: 409 });
    const charges = ((await chargesOf(createServiceRoleClient(), accountId, today)) ?? []).filter(isShown);
    const { data, error } = charges.length
      ? await supabase
          .from("transaction_splits")
          .select("transaction_id,category_id,amount,transactions!inner(budget_account_id)")
          .in("transaction_id", charges.map(({ purchases }) => purchases[purchases.length - 1].id))
          .eq("transactions.budget_account_id", accountId)
      : { data: [], error: null };
    if (error) throw error;
    const upcoming: Upcoming = { coming: comingUp(charges, data, today), changes: chargeChanges(overview(charges, today).changes) };
    return NextResponse.json(upcoming, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Unable to load what's coming up", error);
    return NextResponse.json({ error: "Could not load what’s coming up." }, { status: 500 });
  }
}
