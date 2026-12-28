import { describe, expect, it } from "vitest";
import { findRecurringCharges } from "../find";
import { samplePurchases } from "../sample";
import { overview, sorts } from "../view";

const today = "2026-12-27";
const all = samplePurchases(today);
const view = (purchases = all) => overview(findRecurringCharges({ purchases, today }), today);

describe("the main page", () => {
  it("puts the biggest surprise first and mentions what's new", () => {
    expect(view().changes.map(({ type, charge }) => `${type}: ${charge.name}`)).toEqual([
      "unusual: Riverbend Electric",
      "increased: Netflix",
      "new: Disney+",
    ]);
  });
  it("doesn't call everything new after one month of history", () => {
    const recent = view(all.filter((purchase) => purchase.date >= "2026-12-01"));
    expect(recent.active.length).toBeGreaterThan(0);
    expect(recent.changes).toEqual([]);
  });
  it("lists what's expected in the next two weeks, soonest first", () => {
    const { soon, soonCents } = view();
    expect(soon[0].name).toBe("Lakeside Water District");
    expect(soon.map((charge) => charge.nextDate)).toEqual(soon.map((charge) => charge.nextDate).sort());
    expect(soon.every((charge) => charge.nextDate! <= "2027-01-10")).toBe(true);
    expect(soonCents).toBe(soon.reduce((sum, charge) => sum + charge.expectedCents, 0));
  });
  it("adds up a year of subscriptions apart from a year of bills", () => {
    const some = view(all.filter((purchase) => /ANNUAL MEMBERSHIP|T-MOBILE/.test(purchase.description)));
    expect(some.yearlyCents).toEqual({ subscription: 6500, bill: 85_00 * 12 });
  });
  it("sorts by what a year costs, not by one charge", () => {
    const [first, second] = [...view().active].sort(sorts.cost.compare);
    expect([first.name, second.name]).toEqual(["Maple Court Apartments", "Riverbend Electric"]);
  });
});
