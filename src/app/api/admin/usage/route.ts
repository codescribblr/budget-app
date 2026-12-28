import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveAccountId } from "@/lib/account-context";
import { requireAdmin } from "@/lib/admin";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { flows, saveNames } from "@/lib/usage/names";
import type { UsageReport } from "@/lib/usage/report";
import { knownWords } from "@/lib/usage/server";

const question = z.object({
  days: z.enum(["7", "30", "90", "365"]).default("30").transform(Number),
  zone: z.string().max(60).default("UTC").refine((zone) => {
    try { return !!new Intl.DateTimeFormat("en-US", { timeZone: zone }); } catch { return false; }
  }),
  who: z.enum(["everyone", "others"]).default("everyone"),
});

/** Totals for the admin usage page. The one list with names is the reader's own envelopes. */
export async function GET(request: Request) {
  let userId: string;
  try {
    userId = (await requireAdmin()).user.id;
  } catch {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }
  const parsed = question.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Choose one of the listed periods." }, { status: 400 });
  const { days, zone, who } = parsed.data;
  try {
    const supabase = createServiceRoleClient(), budgetId = await getActiveAccountId();
    const scope = { p_days: days, p_zone: zone, p_without: who === "others" ? userId : null };
    const [use, changes, envelopes] = await Promise.all([
      supabase.rpc("usage_report", { ...scope, p_names: saveNames(knownWords().sends), p_flows: flows }),
      supabase.rpc("usage_who", scope),
      budgetId ? supabase.rpc("usage_envelopes", { p_user: userId, p_budget: budgetId, p_days: days }) : { data: [], error: null },
    ]);
    const error = use.error ?? changes.error ?? envelopes.error;
    if (error) throw error;
    const report = { ...use.data, ...changes.data, mine: envelopes.data } as UsageReport;
    return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Unable to load the usage page:", error);
    return NextResponse.json({ error: "We couldn’t load the usage numbers." }, { status: 500 });
  }
}
