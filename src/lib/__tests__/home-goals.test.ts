import { expect, it } from "vitest";
import { homeGoals } from "../home-goals";
import type { GoalWithDetails } from "../types";

const today = "2026-12-28";
const goal = (id: number, extra: Partial<GoalWithDetails> = {}) =>
  ({
    id, name: `Goal ${id}`, goal_type: "envelope", status: "active", target_amount: 3000, current_balance: 1200, remaining_amount: 1800, progress_percentage: 40,
    monthly_contribution: 200, required_monthly_contribution: 200, target_date: null, is_on_track: true, ...extra,
  }) as GoalWithDetails;
const notes = (...goals: GoalWithDetails[]) => homeGoals(goals, today).goals.map(({ note }) => note);

it("says what a goal that's falling behind needs, next to the plan", () => {
  const late = goal(1, { target_date: "2027-05-01", required_monthly_contribution: 360, is_on_track: false });
  expect(homeGoals([late], today).goals[0]).toMatchObject({
    need: "behind", amount: "$1,200.00 of $3,000.00", percent: 40, href: "/new/goals?goal=1",
    note: "Needs $360.00 a month to make May 1, 2027. The plan is $200.00.",
  });
  expect(notes({ ...late, monthly_contribution: 0 })).toEqual(["Needs $360.00 a month to make May 1, 2027. Nothing is planned yet."]);
});
it("doesn't call a goal behind over a fraction of a cent", () => {
  const close = goal(1, { target_date: "2027-05-01", monthly_contribution: 333.33, required_monthly_contribution: 333.33, is_on_track: false });
  expect(homeGoals([close], today).goals[0]).toMatchObject({ need: null, note: "On track for May 1, 2027" });
});
it("drops the monthly amount once a month or less is left", () => {
  expect(notes(goal(1, { target_date: "2027-01-28", required_monthly_contribution: 1800 }))).toEqual(["Due Jan 28, 2027, with $1,800.00 to go"]);
  expect(notes(goal(1, { target_date: "2026-12-28", required_monthly_contribution: 1800 }))).toEqual(["Due Dec 28, with $1,800.00 to go"]);
});
it("reads a debt as what's left to pay", () => {
  const debt = goal(1, { goal_type: "debt-paydown", status: "overdue", target_date: "2026-12-01", current_balance: 700, remaining_amount: 700 });
  expect(homeGoals([debt], today).goals[0]).toMatchObject({ need: "overdue", amount: "$700.00 left of $3,000.00", note: "Was due Dec 1, with $700.00 still owed" });
});
it("lists past due, then behind, then due soon, and counts the rest", () => {
  const all = [
    goal(1), goal(2, { target_date: "2027-02-20" }), goal(3, { target_date: "2027-09-01", required_monthly_contribution: 300 }),
    goal(4, { target_date: "2026-12-01", status: "overdue" }), goal(5, { target_date: "2027-06-01", required_monthly_contribution: 300 }),
    goal(6, { status: "paused" }), goal(7, { status: "completed" }),
  ];
  const { goals, rest } = homeGoals(all, today);
  expect(goals.map(({ id }) => id)).toEqual([4, 5, 3]);
  expect(rest).toBe("2 more goals, and 1 needs a look too.");
});
it("shows the one due next when none need a look", () => {
  const { goals, rest } = homeGoals([goal(1), goal(2, { target_date: "2027-09-01" }), goal(3, { target_date: "2027-06-01" })], today);
  expect(goals).toMatchObject([{ id: 3, need: null, note: "On track for Jun 1, 2027" }]);
  expect(rest).toBe("2 more goals are moving along.");
  expect(homeGoals([goal(1)], today)).toMatchObject({ goals: [{ note: "$200.00 a month, no set date" }], rest: null });
});
it("has nothing to show when every goal is reached or paused", () => {
  expect(homeGoals([goal(1, { status: "completed" }), goal(2, { status: "paused" })], today)).toEqual({ goals: [], rest: null });
});
