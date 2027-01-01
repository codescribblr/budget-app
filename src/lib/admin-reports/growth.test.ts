import { expect, it } from "vitest";
import { csvCell, rate, reportWindow, reportCSV, type Growth } from "./growth";

it("compares equal elapsed UTC intervals, even during a leap year or daylight saving", () => {
  const period = reportWindow("7", new Date("2024-03-03T14:15:00Z"));
  expect(period.start).toBe("2024-02-26T00:00:00.000Z");
  expect(Date.parse(period.end) - Date.parse(period.start)).toBe(Date.parse(period.start) - Date.parse(period.previous));
  expect(reportWindow("1", new Date("2026-03-08T21:00:00-04:00")).start).toBe("2026-03-09T00:00:00.000Z");
  expect(reportWindow("1", new Date("2027-01-01T00:00:00Z")).start).toBe("2026-12-31T00:00:00.000Z");
});
it("distinguishes no sample from zero and small nonzero rates", () => {
  expect(rate(0, 0)).toBe("—");
  expect(rate(0, 1)).toBe("0%");
  expect(rate(1, 3000)).toBe("<0.1%");
  expect(rate(9999, 10000)).toBe(">99.9%");
  expect(rate(5, 8)).toBe("62.5%");
});
it("quotes CSV and neutralizes formulas", () => {
  expect(csvCell('a"b,c')).toBe('"a""b,c"');
  expect(csvCell(" =1+2")).toBe("\"' =1+2\"");
  expect(csvCell("@sum")).toBe("\"'@sum\"");
});
it("keeps scope, date, and numeric totals in exports and leaves out mail status", () => {
  const output = reportCSV({
    period: reportWindow("7"), admins: false, reliability: null,
    growth: { current: { active: 12 }, previous: { active: 10 }, newUsers: {}, mail: { sent: 99 },
      plans: { rates: [], events: [] }, days: [], cohorts: [], methods: [], features: [], campaigns: [],
    } as unknown as Growth,
  });
  expect(output).toContain('"false","activity","current","active","12"');
  expect(output).toContain('"previous","active","10"');
  expect(output).not.toContain("sent");
});
