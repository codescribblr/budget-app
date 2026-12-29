import { NextRequest, NextResponse } from "next/server";
import { isPairKey } from "@/lib/same-account";
import { getAuthenticatedUser } from "@/lib/supabase-queries";

/** This person says two accounts that look the same are different. The body is { key }. */
export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const { key } = await request.json();
    if (!isPairKey(key)) return NextResponse.json({ error: "We couldn’t read that. Reload and try again." }, { status: 400 });
    const { data: profile, error } = await supabase.from("user_profiles").select("different_accounts").eq("user_id", user.id).maybeSingle();
    if (error) throw error;
    // Newest last. Old pairs fall off long before anyone has this many.
    const different = [...new Set([...(profile?.different_accounts ?? []), key])].slice(-200);
    const { error: saving } = await supabase.from("user_profiles").upsert({ user_id: user.id, different_accounts: different, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    if (saving) throw saving;
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Error saving that two accounts are different:", error);
    return NextResponse.json({ error: "Couldn’t save that. Please try again." }, { status: 500 });
  }
}
