import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { ranges, reportWindow } from "@/lib/admin-reports/growth";
import { signupEmailReady } from "@/lib/notifications/signup-email";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { saveNames } from "@/lib/usage/names";
import { knownWords } from "@/lib/usage/server";

export const dynamic = "force-dynamic";
const query = z.object({
  days: z.enum(ranges).default("30"),
  admins: z.enum(["include", "exclude"]).default("exclude"),
}).strict();

const reply = (payload: object, status = 200) =>
  NextResponse.json(payload, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request) {
  const reader = await requireAdmin().catch(() => null);
  if (!reader) return reply({ error: "Admin access required." }, 403);
  const input = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!input.success) return reply({ error: "Check your report filters." }, 400);

  const period = reportWindow(input.data.days);
  const admins = input.data.admins === "include";
  const params = { p_start: period.start, p_end: period.end, p_previous: period.previous, p_include_admin: admins };
  try {
    const db = createServiceRoleClient();
    const names = saveNames(knownWords().sends);
    const [growthResult, healthResult] = await Promise.allSettled([
      Object.keys(names).length ? db.rpc("admin_growth", {
        ...params, p_names: names, p_reader: reader.user.id,
      }) : Promise.reject(new Error("No app actions available")),
      db.rpc("admin_reliability", params),
    ]);
    const growth = growthResult.status === "fulfilled" && !growthResult.value.error ? growthResult.value.data : null;
    const reliability = healthResult.status === "fulfilled" && !healthResult.value.error ? healthResult.value.data : null;
    if (growth && growth.mail) growth.mail.ready = signupEmailReady();
    if (growth || reliability) return reply({ period, admins, growth, reliability });
  } catch {
    // Database errors may contain internal or account details.
  }
  return reply({ error: "We couldn’t load these reports. Please try again." }, 503);
}
