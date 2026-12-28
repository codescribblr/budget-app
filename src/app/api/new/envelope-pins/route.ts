import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveAccountId } from "@/lib/account-context";
import { getAuthenticatedUser } from "@/lib/supabase-queries";

const change = z.strictObject({ envelope: z.number().int().positive(), pinned: z.boolean() });

/** Pins an envelope to this person's home page, or takes it off. Viewers can too: it's theirs, not the budget's. */
export async function PUT(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const parsed = change.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "That request couldn’t be read. Reload the page and try again." }, { status: 400 });
    const { envelope, pinned } = parsed.data;
    const accountId = await getActiveAccountId();
    const { data: found, error: missing } = await supabase.from("categories").select("id").eq("id", envelope).eq("account_id", accountId ?? 0).maybeSingle();
    if (missing) throw missing;
    if (!found) return NextResponse.json({ error: "That envelope isn’t in this budget anymore." }, { status: 404 });
    const pins = supabase.from("envelope_pins");
    const { error } = pinned
      ? await pins.upsert({ user_id: user.id, category_id: envelope }, { onConflict: "user_id,category_id", ignoreDuplicates: true })
      : await pins.delete().eq("user_id", user.id).eq("category_id", envelope);
    if (error) throw error;
    return NextResponse.json({ envelope, pinned });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("Unable to change a pin", error);
    return NextResponse.json({ error: "That pin couldn’t be saved. Try again." }, { status: 500 });
  }
}
