import type { NextRequest } from "next/server";
import { z } from "zod";
import { publicRequestUrl } from "@/lib/deployment/request-url";
import { CAMPAIGN_MEDIA, CAMPAIGN_PAGES, CAMPAIGN_SOURCES, isCampaignName } from "@/lib/growth/campaigns";
import { scheduleVisitConfirmation, visitId } from "@/lib/growth/visit-server";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";

const visit = z.union([
  z.object({ event: z.literal("confirmed") }).strict(),
  z.object({
    event: z.enum(["visit", "signup"]),
    landing: z.enum(CAMPAIGN_PAGES),
    source: z.enum([...CAMPAIGN_SOURCES, "untagged", "other"]),
    medium: z.enum([...CAMPAIGN_MEDIA, "untagged", "other"]),
    campaign: z.string().refine(value => value === "other" || value === "untagged" || isCampaignName(value)),
  }).strict(),
]);

// Keep a bounded one-minute limit per process and per visit without collecting IP addresses.
let reset = 0, requests = 0;
const visits = new Map<string, number>();
function limited(id: string) {
  if (Date.now() >= reset) {
    reset = Date.now() + 60_000;
    requests = 0;
    visits.clear();
  }
  if (requests >= 300 || (visits.get(id) ?? 0) >= 8) return true;
  requests++;
  visits.set(id, (visits.get(id) ?? 0) + 1);
  return false;
}

const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: NextRequest) {
  try {
    if (process.env.NEXT_PUBLIC_DEPLOYMENT_MODE === "staging" ||
        request.headers.get("origin") !== publicRequestUrl(request).origin) return reply(403);
    const id = visitId(request);
    const size = Number(request.headers.get("content-length"));
    if (!id || request.headers.get("content-type") !== "application/json" ||
        !Number.isInteger(size) || size <= 0 || size > 384) return reply(400);
    if (limited(id)) return reply(429);
    const parsed = visit.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return reply(400);
    const input = parsed.data;
    if (input.event === "confirmed") {
      // Email signup with an immediate session. The other flows finish in server routes.
      const { data: { user } } = await (await createClient()).auth.getUser();
      if (user) scheduleVisitConfirmation(request, user.id);
    } else {
      const { error } = await createServiceRoleClient().rpc("record_campaign_visit", {
        p_id: id, p_landing_page: input.landing, p_source: input.source,
        p_medium: input.medium, p_campaign: input.campaign, p_signup: input.event === "signup",
      });
      if (error) throw error;
    }
    return reply(204);
  } catch {
    return reply(503);
  }
}
