import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { getActiveAccountId } from "@/lib/account-context";
import { loadUsualEnvelopes } from "@/lib/usual-envelopes";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0)
    return NextResponse.json({ error: "Invalid transaction" }, { status: 400 });
  try {
    const { supabase } = await getAuthenticatedUser();
    const budgetId = await getActiveAccountId();
    if (!budgetId)
      return NextResponse.json({ error: "No budget is open" }, { status: 400 });
    const usual = await loadUsualEnvelopes(supabase, budgetId, id);
    if (!usual)
      return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
    return NextResponse.json(usual);
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized")
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Unable to load usual envelopes:", error);
    return NextResponse.json(
      { error: "Could not load suggestions." },
      { status: 500 },
    );
  }
}
