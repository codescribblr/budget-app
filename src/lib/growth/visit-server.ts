import { after, type NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { VISIT_COOKIE, VISIT_ID } from "./campaigns";

export function visitId(request: NextRequest) {
  const id = request.cookies.get(VISIT_COOKIE)?.value;
  return id && VISIT_ID.test(id) ? id : null;
}

/** Call only with the identity returned by Supabase. Analytics must never interrupt login. */
export function scheduleVisitConfirmation(request: NextRequest, userId: string) {
  const id = visitId(request);
  if (!id || process.env.NEXT_PUBLIC_DEPLOYMENT_MODE === "staging") return;
  try {
    after(async () => {
      try {
        const { error } = await createServiceRoleClient().rpc("confirm_campaign_signup", { p_id: id, p_user: userId });
        if (error) throw error;
      } catch {
        console.warn("Could not record a campaign signup.");
      }
    });
  } catch {
    // The request has already ended. Leave this visit unattributed.
  }
}
