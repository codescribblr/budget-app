import { tick } from "@/lib/plaid/link";
import { sendSignupEmails } from "@/lib/notifications/signup-email";
import { cronAuthorization } from "@/lib/scheduled-jobs/cron-auth";
import { NextRequest, NextResponse } from "next/server";
import { runJobsRequest } from "@/lib/scheduled-jobs/run-request";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
// Legacy aliases share the same atomic claims and only process due jobs.
export async function GET(request: NextRequest) {
  if (cronAuthorization(request.headers.get("authorization")) !== 200)
    return runJobsRequest(request);
  const [jobs, plaid, signups] = await Promise.allSettled([
    runJobsRequest(request),
    tick(),
    sendSignupEmails(),
  ]);
  if (jobs.status === "rejected" || plaid.status === "rejected")
    return NextResponse.json(
      { success: false, error: "Scheduled connection check unavailable" },
      { status: 503 },
    );
  if (signups.status === "rejected" && jobs.value.ok)
    return NextResponse.json(
      { success: false, error: "Signup email check unavailable" },
      { status: 503 },
    );
  return jobs.value;
}
