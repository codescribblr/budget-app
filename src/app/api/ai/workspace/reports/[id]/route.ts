import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  assistantAccess,
  assistantFailure,
  AssistantError,
  readReport,
} from "@/lib/ai/assistant-server";
import {
  nextReview,
  periodLabels,
  reportDates,
  reportDefinition,
  type ReportPeriod,
} from "@/lib/ai/report-definition";
import { loadBudgetReviewRows } from "@/lib/budget-review-data";
import { summarizeBudgetReview } from "@/lib/budget-review";
import { createServiceRoleClient } from "@/lib/supabase/server";

type Route = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, { params }: Route) {
  try {
    const scope = await assistantAccess(
      Number(request.nextUrl.searchParams.get("budget")),
    );
    const { id } = await params;
    if (!z.uuid().safeParse(id).success)
      throw new AssistantError("Report unavailable.", 404);
    const report = await readReport(scope, id);
    const definition = reportDefinition.parse(report.definition);
    const period =
      request.nextUrl.searchParams.get("period") ?? definition.period;
    if (
      !Object.hasOwn(periodLabels, period) ||
      (period === "custom" && definition.period !== "custom")
    )
      throw new AssistantError("Choose a valid period.", 400);
    const today = z.iso
      .date()
      .parse(
        request.nextUrl.searchParams.get("today") ??
          new Date().toISOString().slice(0, 10),
      );
    const dates = reportDates(period as ReportPeriod, today, definition);
    const rawEnvelope = request.nextUrl.searchParams.get("envelope");
    const envelope =
      rawEnvelope === null
        ? (definition.envelopeId ?? null)
        : rawEnvelope === "all"
          ? null
          : Number(rawEnvelope);
    const { categories, transactions } = await loadBudgetReviewRows(
      scope.supabase,
      scope.accountId,
      dates.start,
      dates.end,
    );
    if (envelope !== null && !categories.some((c) => c.id === envelope))
      throw new AssistantError("The selected envelope is unavailable.", 404);
    const months: string[] = [];
    const cursor = new Date(dates.start.slice(0, 7) + "-01T00:00:00Z");
    while (cursor.toISOString().slice(0, 7) <= dates.end.slice(0, 7)) {
      months.push(cursor.toISOString().slice(0, 7));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    const data = summarizeBudgetReview(
      transactions,
      categories,
      dates,
      null,
      months,
      false,
      envelope,
    );
    return NextResponse.json({
      report,
      definition,
      data,
      period,
      envelope,
      options: categories
        .filter((c) => !c.is_system && !c.is_buffer)
        .map((c) => ({ id: c.id, name: c.name })),
    });
  } catch (error) {
    return assistantFailure(error);
  }
}

const schedule = z.object({
  budget: z.number().int().positive(),
  cadence: z.enum(["weekly", "monthly"]).nullable(),
  expectedDue: z.iso.date().nullable(),
});
export async function PATCH(request: NextRequest, { params }: Route) {
  try {
    const input = schedule.safeParse(await request.json().catch(() => null));
    if (!input.success)
      throw new AssistantError("Choose a valid review schedule.", 400);
    const scope = await assistantAccess(input.data.budget);
    const report = await readReport(scope, (await params).id);
    const { cadence, expectedDue } = input.data;
    const due = cadence
      ? nextReview(cadence, new Date().toISOString().slice(0, 10))
      : null;
    let query = createServiceRoleClient()
      .from("ai_reports")
      .update({ cadence, next_review: due })
      .eq("id", report.id)
      .eq("conversation_id", report.conversation_id);
    query = expectedDue
      ? query.eq("next_review", expectedDue)
      : query.is("next_review", null);
    const { data, error } = await query
      .select("id,cadence,next_review")
      .maybeSingle();
    if (error) throw error;
    if (!data)
      throw new AssistantError(
        "The schedule changed. Refresh to see its latest date.",
        409,
      );
    return NextResponse.json(data);
  } catch (error) {
    return assistantFailure(error);
  }
}
