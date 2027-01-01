import { z } from "zod";

export const periodLabels = {
  month: "This month",
  previous: "Last month",
  quarter: "Last 3 months",
  half: "Last 6 months",
  year: "Year to date",
  custom: "Saved dates",
} as const;
const date = z.iso.date().refine((s) => s >= "1900-01-01" && s <= "2100-12-31");
const block = z
  .object({
    source: z.enum(["totals", "envelopes", "merchants", "trend", "flow"]),
    view: z.enum(["metrics", "bars", "donut", "table", "line", "diagram"]),
    title: z.string().trim().min(1).max(90),
  })
  .refine(
    ({ source, view }) =>
      ({
        totals: ["metrics", "table"],
        envelopes: ["bars", "donut", "table"],
        merchants: ["bars", "donut", "table"],
        trend: ["line", "table"],
        flow: ["diagram", "table"],
      })[source].includes(view),
    "Unsupported chart for this data",
  );
export const reportDefinition = z
  .object({
    title: z.string().trim().min(1).max(90),
    description: z.string().trim().max(220),
    period: z.enum(["month", "previous", "quarter", "half", "year", "custom"]),
    start: date.nullish(),
    end: date.nullish(),
    envelopeId: z.number().int().positive().nullish(),
    blocks: z.array(block).min(1).max(6),
  })
  .refine(
    (r) =>
      r.period !== "custom" ||
      (r.start &&
        r.end &&
        r.start <= r.end &&
        Date.parse(r.end) - Date.parse(r.start) <= 5 * 366 * 86400000),
    "Invalid saved date range",
  );
export const assistantAnswer = z
  .object({
    answer: z.string().trim().min(1).max(20000),
    report: reportDefinition.nullable(),
    cadence: z.enum(["weekly", "monthly"]).nullish(),
  })
  .refine((r) => !r.cadence || r.report, "A review needs a report");
export type ReportDefinition = z.infer<typeof reportDefinition>;
export type ReportPeriod = ReportDefinition["period"];
export type Cadence = "weekly" | "monthly";

export function reportDates(
  period: ReportPeriod,
  today: string,
  saved: Pick<ReportDefinition, "start" | "end">,
) {
  if (period === "custom" && saved.start && saved.end)
    return { start: saved.start, end: saved.end };
  const [year, month] = today.split("-").map(Number);
  const at = (m: number, day: number) =>
    new Date(Date.UTC(year, m, day)).toISOString().slice(0, 10);
  if (period === "previous")
    return { start: at(month - 2, 1), end: at(month - 1, 0) };
  const offset = period === "quarter" ? 3 : period === "half" ? 6 : 1;
  return { start: at(period === "year" ? 0 : month - offset, 1), end: today };
}

export function nextReview(cadence: Cadence, today: string) {
  const [y, m, d] = today.split("-").map(Number);
  return new Date(
    cadence === "weekly"
      ? Date.UTC(y, m - 1, d + 7)
      : Date.UTC(
          y,
          m,
          Math.min(d, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()),
        ),
  )
    .toISOString()
    .slice(0, 10);
}

export interface ChatWindow {
  limit: number | null;
  remaining: number | null;
  resetAt: string;
}
export type ChatQuota = {
  blocked: boolean;
  windows: Record<"daily" | "budgetDaily" | "weekly" | "monthly", ChatWindow>;
};
export interface AssistantMessage {
  role: "assistant" | "user";
  content: string;
  timestamp?: string;
  reportId?: string;
  reportTitle?: string;
}
export interface ConversationSummary {
  id: string;
  title: string;
  updated_at: string;
}
export interface SavedReport {
  id: string;
  conversation_id: string;
  title: string;
  created_at: string;
  cadence: Cadence | null;
  next_review: string | null;
  /** The chat it came from was removed. The report stays, and a question about it starts a new chat. */
  chatRemoved: boolean;
}
export interface AssistantLibrary {
  conversations: ConversationSummary[];
  reports: SavedReport[];
  quota: ChatQuota;
}
