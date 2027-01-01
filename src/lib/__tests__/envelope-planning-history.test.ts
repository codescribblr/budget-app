import { describe, expect, it } from "vitest";
import {
  calculateEnvelopeHistory,
  groupEnvelopeHistory,
  planningMonths,
  type EnvelopeHistory,
  type EnvelopePlanInput,
  type HistoryEntry,
  type PlanningCategory,
  type PlanningSplit,
} from "../envelope-planning-history";

const months = planningMonths("2027-03");
const category: PlanningCategory = {
  id: 1, created_at: "2026-10-10T12:00:00Z", prior: [],
  is_system: false, is_buffer: null, is_archived: null,
};
function split(id: number, date: string, amount: number, categoryId = 1, credit = false): PlanningSplit {
  return {
    category_id: categoryId, transaction_id: id, amount,
    transactions: { date, description: "Corner store", transaction_type: credit ? "income" : null, budget_account_id: 5 },
  };
}
const plan: EnvelopePlanInput = { plan: 100, type: "monthly", available: 25 };
function activity(...amounts: number[]): EnvelopeHistory {
  const fullFrom = 12 - amounts.length;
  const history: EnvelopeHistory["history"] = Array.from({ length: fullFrom }, () => null);
  amounts.forEach((cost, id) => history.push(cost ? [
    { id, date: 1, amount: -cost, kind: "expense", label: "Store" },
  ] : []));
  history.push([]);
  return { fullFrom, history };
}

describe("envelope history", () => {
  it("keeps the current month separate across calendar years", () => {
    expect(months).toHaveLength(13);
    expect(months[0]).toBe("2026-03");
    expect(months.slice(-4)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03"]);
    for (const invalid of ["", "2027-3", "2027-00", "2027-13", "2027-12-01", "0000-04"])
      expect(planningMonths(invalid)).toEqual([]);
  });

  it("keeps partial months open for activity and distinguishes no history from zero spending", () => {
    const data = groupEnvelopeHistory(5, months, [category], [
      split(1, "2026-09-12", 0.1), split(1, "2026-09-12", 0.2),
      split(2, "2026-09-19", 1, 1, true), split(3, "2027-03-01", 33),
    ])[1];
    expect(data.fullFrom).toBe(7);
    expect(data.history[5]).toBeNull();
    expect(data.history[6]).toEqual([
      { id: 2, date: 19, label: "Corner store", amount: 1, kind: "credit" },
      { id: 1, date: 12, label: "Corner store", amount: -0.3, kind: "expense" },
    ]);
    expect(data.history[7]).toEqual([]);
    expect(calculateEnvelopeHistory(plan, data, 6)).toMatchObject({
      spent: 33, series: [null, 0, 0, 0, 0, 0], count: 5, rec: "none",
      periodCredits: 0, reason: "No recorded spending",
    });
  });

  it("recognizes history from the first day and backfills predating the window", () => {
    const data = groupEnvelopeHistory(5, months, [
      category, { ...category, id: 2, prior: [{ id: 45 }] },
      { ...category, id: 3, created_at: "2027-03-10" },
    ], [split(1, "2026-08-01", 2)]);
    expect(data[1].fullFrom).toBe(5);
    expect(data[2].fullFrom).toBe(0);
    expect(data[3].fullFrom).toBe(12);
    expect(data[3].history[12]).toEqual([]);
  });

  it("rejects a broken split instead of presenting partial totals", () => {
    expect(() => groupEnvelopeHistory(5, months, [category], [split(1, "2026-10-15", NaN)])).toThrow();
  });
});

describe("spending suggestions", () => {
  it("compares complete months with the draft and excludes the current month", () => {
    const data = activity(70, 110, 130, 120, 140, 150);
    data.history[12] = [{ id: 7, date: 11, label: "Store", amount: -750, kind: "expense" }];
    expect(calculateEnvelopeHistory(plan, data, 6)).toMatchObject({
      rec: "up", suggestion: 120, delta: 20, average: 120, over: 5, under: 1, variance: 120, spent: 750,
    });
    expect(calculateEnvelopeHistory({ ...plan, plan: 120 }, data, 6)).toMatchObject({
      rec: "hold", suggestion: 120, delta: 0, variance: 0, over: 3, under: 2,
    });
    expect(calculateEnvelopeHistory(plan, data, 3)).toMatchObject({ suggestion: 135, average: 136.67 });
  });

  it("requires a majority and a gap greater than both $5 and 5%", () => {
    expect(calculateEnvelopeHistory(plan, activity(90, 90, 90), 3).rec).toBe("down");
    expect(calculateEnvelopeHistory(plan, activity(100, 101, 155), 3).rec).toBe("up");
    expect(calculateEnvelopeHistory(plan, activity(90, 90, 240), 3).rec).toBe("hold");
    expect(calculateEnvelopeHistory(plan, activity(105, 105, 105), 3).rec).toBe("hold");
    expect(calculateEnvelopeHistory({ ...plan, plan: 200 }, activity(210, 210, 210), 3).rec).toBe("hold");
    expect(calculateEnvelopeHistory({ ...plan, plan: 20 }, activity(16, 16, 16), 3).rec).toBe("hold");
  });

  it("rounds to whole dollars below $50, with a $1 floor, and $5 otherwise", () => {
    expect(calculateEnvelopeHistory(plan, activity(7.25, 7.25, 7.25), 3).suggestion).toBe(7);
    expect(calculateEnvelopeHistory(plan, activity(0, 0, 0.1), 3).suggestion).toBe(1);
    expect(calculateEnvelopeHistory(plan, activity(52.5, 52.5, 52.5), 3).suggestion).toBe(55);
  });

  it("never cuts empty, new, goal, reserve, or invalid budgets based on purchases", () => {
    for (const history of [undefined, activity(), activity(20, 25), activity(0, 0, 0)])
      expect(calculateEnvelopeHistory(plan, history, 6)).toMatchObject({ suggestion: null, rec: "none" });
    expect(calculateEnvelopeHistory({ ...plan, goal: true }, activity(1, 1, 1), 6).reason).toBe("Linked to a goal");
    expect(calculateEnvelopeHistory({ ...plan, type: "reserve", target: 250 }, activity(1, 1, 1), 6).why).toContain("3 more months");
    expect(calculateEnvelopeHistory({ ...plan, plan: null }, activity(1, 1, 1), 6)).toMatchObject({
      suggestion: null, reason: "Check the budget", variance: null,
    });
  });

  it("subtracts credits only on request and avoids recommending cuts when credits cover purchases", () => {
    const data = activity(150, 150, 150);
    const credit: HistoryEntry = { id: 10, date: 4, kind: "credit", amount: 75, label: "Refund" };
    for (const i of [9, 10, 11, 12]) data.history[i]!.push(credit);
    expect(calculateEnvelopeHistory(plan, data, 3)).toMatchObject({
      rec: "up", suggestion: 150, periodCredits: 225, spent: 0, series: [150, 150, 150],
    });
    expect(calculateEnvelopeHistory(plan, data, 3, true)).toMatchObject({
      rec: "down", suggestion: 75, spent: -75, series: [75, 75, 75],
    });
    data.history[9]!.push({ ...credit, id: 11, amount: 225 });
    expect(calculateEnvelopeHistory(plan, data, 3, true)).toMatchObject({
      rec: "none", reason: "Review credits", series: [-150, 75, 75],
    });
  });

  it("bases yearly suggestions and credits on 12 full months for every chart range", () => {
    const yearly = { ...plan, type: "annual" as const };
    const data = activity(1800, ...Array(11).fill(0));
    data.history[0]!.push({ id: 30, date: 5, amount: 600, label: "Rebate", kind: "credit" });
    for (const range of [3, 6, 12] as const) {
      expect(calculateEnvelopeHistory(yearly, data, range)).toMatchObject({
        period: 12, periodCredits: 600, rec: "up", suggestion: 150, count: range,
      });
      expect(calculateEnvelopeHistory(yearly, data, range, true).rec).toBe("hold");
    }
    expect(calculateEnvelopeHistory(yearly, { ...data, fullFrom: 1 }, 12).rec).toBe("none");
  });
});
