import { describe, expect, it } from "vitest";
import {
  assistantAnswer,
  nextReview,
  reportDates,
  reportDefinition,
  type ReportDefinition,
} from "../ai/report-definition";
const report: ReportDefinition = {
  title: "My report",
  description: "",
  period: "quarter",
  blocks: [{ source: "envelopes", view: "donut", title: "Where it went" }],
};
describe("private assistant reports", () => {
  it("supports ordinary chat and validates the widgets that can be saved", () => {
    expect(
      assistantAnswer.safeParse({
        answer: "Here is your answer.",
        report: null,
      }).success,
    ).toBe(true);
    expect(reportDefinition.safeParse(report).success).toBe(true);
    expect(
      reportDefinition.safeParse({
        ...report,
        blocks: [{ source: "envelopes", view: "line", title: "Wrong data" }],
      }).success,
    ).toBe(false);
    expect(reportDefinition.safeParse({ ...report, blocks: [] }).success).toBe(
      false,
    );
    expect(
      assistantAnswer.safeParse({
        answer: "Scheduled",
        cadence: "weekly",
        report: null,
      }).success,
    ).toBe(false);
  });
  it("moves rolling periods through year boundaries and keeps fixed dates", () => {
    expect(reportDates("quarter", "2026-01-10", {})).toEqual({
      start: "2025-11-01",
      end: "2026-01-10",
    });
    expect(reportDates("previous", "2024-03-01", {})).toEqual({
      start: "2024-02-01",
      end: "2024-02-29",
    });
    const dates = { start: "2025-09-10", end: "2025-10-12" };
    expect(reportDates("custom", "2026-01-10", dates)).toEqual(dates);
    expect(
      reportDefinition.safeParse({
        ...report,
        period: "custom",
        start: dates.end,
        end: dates.start,
      }).success,
    ).toBe(false);
  });
  it("advances review dates at month and year boundaries", () => {
    expect(nextReview("monthly", "2024-01-31")).toBe("2024-02-29");
    expect(nextReview("weekly", "2025-12-28")).toBe("2026-01-04");
  });
});
