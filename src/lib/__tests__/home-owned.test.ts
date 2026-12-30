import { describe, expect, it } from "vitest";
import { ownedGroups } from "../home-owned";
import type { Loan, NonCashAsset } from "../types";

const asset = (id: number, asset_type: string, current_value: number, name = `Asset ${id}`) =>
  ({ id, name, asset_type, current_value, updated_at: "2026-12-01T00:00:00Z" }) as NonCashAsset;
const loan = (id: number, balance: number, linked: number | null = null, name = `Loan ${id}`) =>
  ({ id, name, balance, linked_non_cash_asset_id: linked, updated_at: "2026-12-01T00:00:00Z" }) as Loan;

describe("everything else on the home page", () => {
  it("puts each asset under its kind and lists all of them, largest first", () => {
    const groups = ownedGroups([
      asset(1, "vehicle", 10), asset(2, "real_estate", 100), asset(3, "real_estate", 300), asset(4, "real_estate", 200),
      asset(5, "real_estate", 50), asset(6, "cryptocurrency", 5), asset(7, "investment", 7), asset(8, "art", 1),
    ], []);
    expect(groups.map(({ title, count }) => [title, count])).toEqual([
      ["Property", "4 properties"], ["Investments", "2 accounts"], ["Vehicles & other", "2 items"],
    ]);
    expect(groups[0].items.map(({ amount }) => amount)).toEqual([300, 200, 100, 50]);
    expect(groups[0]).toMatchObject({ total: 650, afterLoans: false });
  });
  it("shows how much of an asset is theirs after every loan on it", () => {
    const [property] = ownedGroups([asset(1, "real_estate", 400_000.1)], [loan(1, 250_000.05, 1, "Mortgage"), loan(2, 50_000, 1, "Second")]);
    expect(property).toMatchObject({ total: 100_000.05, afterLoans: true });
    expect(property.items[0].debt).toMatchObject({ owed: 300_000.05, yours: 100_000.05, href: "/new/loans", names: "Mortgage, Second" });
    expect(property.items[0].debt!.percent).toBeCloseTo(25, 1);
  });
  it("never draws a bar below zero when more is owed than it's worth", () => {
    const [other] = ownedGroups([asset(1, "vehicle", 9_000)], [loan(3, 12_000, 1)]);
    expect(other.items[0].debt).toMatchObject({ yours: -3_000, percent: 0, href: "/new/loans/3" });
    expect(other.total).toBe(-3_000);
  });
  it("leaves out paid-off loans, and lists loans whose asset isn't here on their own", () => {
    const groups = ownedGroups([asset(1, "real_estate", 100)], [loan(1, 0, 1), loan(2, 0), loan(3, 40), loan(4, 60, 99)]);
    expect(groups.map(({ key }) => key)).toEqual(["property", "loans"]);
    expect(groups[0].items[0].debt).toBeNull();
    expect(groups[1]).toMatchObject({ count: "2 loans", total: 100 });
  });
  it("has nothing to show without records", () => {
    expect(ownedGroups([], [])).toEqual([]);
  });
});
