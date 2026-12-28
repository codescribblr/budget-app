import { NextResponse } from "next/server";
import { getActiveAccountId } from "@/lib/account-context";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { usageBatch } from "@/lib/usage/events";
import { knownWords, onlyOurWords } from "@/lib/usage/server";

const answer = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Saves how the app was used. The page never waits for this or shows its errors. */
export async function POST(request: Request) {
  try {
    const { user } = await getAuthenticatedUser();
    const parsed = usageBatch.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return answer({ error: "Not something we record." }, 400);
    const budgetId = await getActiveAccountId();
    if (!budgetId) return answer({ error: "Choose a budget first." }, 409);
    const { device, tab, version, events } = parsed.data, words = knownWords();
    const { error } = await createServiceRoleClient().rpc("record_usage", {
      p_user: user.id, p_budget: budgetId, p_device: device, p_tab: tab, p_version: version,
      p_events: events.map((event) => onlyOurWords(event, words)),
    });
    if (error) throw error;
    return answer({ saved: true });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return answer({ error: "Unauthorized" }, 401);
    console.error("Usage request failed:", error);
    return answer({ error: "Something went wrong. Try again." }, 500);
  }
}
