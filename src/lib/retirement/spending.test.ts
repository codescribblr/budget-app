import { describe, expect, it } from "vitest";
import { actualSpending, monthsBefore, type SpendingRow } from "./spending";

const envelopes = [
  { id: 1, is_system: false, is_buffer: false, is_goal: false }, { id: 2, is_system: true, is_buffer: false, is_goal: false },
  { id: 3, is_system: false, is_buffer: true, is_goal: false }, { id: 4, is_system: false, is_buffer: false, is_goal: true },
];
const spent = (date: string, amount: number, category = 1, type = "expense"): SpendingRow => ({ date, total_amount: amount, transaction_type: type, splits: [{ category_id: category, amount }] });

describe("what a month really costs", () => {
  it("looks at the year of full months before this one", () => {
    expect(monthsBefore("2027-01-15")).toEqual({ start: "2026-01-01", end: "2027-01-01" });
    expect(monthsBefore("2027-08-01")).toEqual({ start: "2026-08-01", end: "2027-08-01" });
  });
  it("averages purchases less refunds", () => {
    const rows = [spent("2026-10-03", 300), spent("2026-11-03", 500), spent("2026-12-03", 250.5), spent("2026-12-20", 50.5, 1, "income")];
    expect(actualSpending(rows, envelopes)).toEqual({ monthly: 333.33, months: 3 });
  });
  it("leaves out transfers, the buffer and money spent from goals", () => {
    const rows = [spent("2026-10-03", 300), spent("2026-11-03", 300), spent("2026-12-03", 300), spent("2026-12-04", 9_000, 2), spent("2026-12-05", 9_000, 3), spent("2026-12-06", 9_000, 4)];
    expect(actualSpending(rows, envelopes)?.monthly).toBe(300);
  });
  it("counts a purchase without an envelope, but not pay without one", () => {
    const loose = (date: string, total_amount: number, transaction_type: string): SpendingRow => ({ date, total_amount, transaction_type, splits: [] });
    expect(actualSpending([loose("2026-10-03", 100, "expense"), loose("2026-11-03", 100, "expense"), loose("2026-12-03", 100, "expense"), loose("2026-12-04", 4_000, "income")], envelopes)).toEqual({ monthly: 100, months: 3 });
  });
  it("says nothing with less than three months, and doesn't count months before the first purchase", () => {
    expect(actualSpending([spent("2026-11-03", 300), spent("2026-12-03", 300)], envelopes)).toBeNull();
    expect(actualSpending([], envelopes)).toBeNull();
    // A quiet month in the middle still counts.
    expect(actualSpending([spent("2026-09-03", 400), spent("2026-12-03", 400)], envelopes)).toEqual({ monthly: 200, months: 4 });
  });
});
