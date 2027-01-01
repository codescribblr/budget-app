import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveAccountId } from "@/lib/account-context";
import { readDays } from "@/lib/db/tag-pages";
import { daysBetween } from "@/lib/recurring-charges/schedule";
import { getAuthenticatedUser } from "@/lib/supabase-queries";

const wanted = z
  .object({ budgetId: z.coerce.number().int().positive(), from: z.iso.date(), to: z.iso.date() })
  .refine(({ from, to }) => from <= to && daysBetween(from, to) <= 400);

/** Every transaction on some days, tagged or not, to find ones a tag missed or a rule would match. */
export async function GET(request: NextRequest) {
  try {
    const { supabase } = await getAuthenticatedUser();
    const parsed = wanted.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return NextResponse.json({ error: "Those dates couldn’t be read." }, { status: 400 });
    const { budgetId, from, to } = parsed.data;
    if ((await getActiveAccountId()) !== budgetId) return NextResponse.json({ error: "Your active budget changed. Reload to continue.", code: "BUDGET_CHANGED" }, { status: 409 });
    return NextResponse.json(await readDays(supabase, budgetId, from, to), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Transactions for tags failed:", error);
    return NextResponse.json({ error: "We couldn’t load these transactions." }, { status: 500 });
  }
}
