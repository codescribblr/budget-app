import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveAccountId } from "@/lib/account-context";
import { getAuthenticatedUser } from "@/lib/supabase-queries";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { usageFeatures, usagePages } from "@/lib/usage/names";

// Strict, so a request carrying anything else is refused as a whole.
const page = z.enum(usagePages);
const sent = z.strictObject({
  device: z.enum(["phone", "desktop"]),
  events: z.array(z.discriminatedUnion("event", [
    z.strictObject({ event: z.literal("page_opened"), page }),
    z.strictObject({ event: z.literal("envelope_opened"), page, envelope: z.number().int().positive() }),
    z.strictObject({ event: z.literal("feature_used"), page, feature: z.enum(usageFeatures) }),
  ])).min(1).max(40),
});
const choice = z.strictObject({ on: z.boolean() });

const answer = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

async function respond(work: (userId: string) => Promise<Response>) {
  try {
    const { user } = await getAuthenticatedUser();
    return await work(user.id);
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return answer({ error: "Unauthorized" }, 401);
    console.error("Usage request failed:", error);
    return answer({ error: "Something went wrong. Try again." }, 500);
  }
}

/** Saves a few named events. The page never waits for this or shows its errors. */
export const POST = (request: Request) => respond(async (userId) => {
  const parsed = sent.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return answer({ error: "Not something we record." }, 400);
  const budgetId = await getActiveAccountId();
  if (!budgetId) return answer({ error: "Choose a budget first." }, 409);
  const { data, error } = await createServiceRoleClient().rpc("record_usage", {
    p_user: userId, p_budget: budgetId, p_device: parsed.data.device, p_events: parsed.data.events,
  });
  if (error) throw error;
  return answer({ on: data === true });
});

/** Whether we record this person's use. */
export const GET = () => respond(async (userId) => {
  const { data, error } = await createServiceRoleClient().rpc("usage_is_on", { p_user: userId });
  if (error) throw error;
  return answer({ on: data === true });
});

/** Turns it on or off for this person only. Off also deletes what we have. */
export const PUT = (request: Request) => respond(async (userId) => {
  const parsed = choice.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return answer({ error: "Choose on or off." }, 400);
  const { data, error } = await createServiceRoleClient().rpc("set_usage_choice", { p_user: userId, p_on: parsed.data.on });
  if (error) throw error;
  return answer({ on: data === true });
});
