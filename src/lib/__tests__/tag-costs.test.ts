import { describe, expect, it } from "vitest";
import { barLabel, busiestStretch, compareTags, costOf, costOverTime, dateBefore, dateSpan, entriesFor, mainDifference, previewMerge, within, withoutTag, type TaggedTransaction } from "../tag-costs";

const [BEACH, KIDS, CABIN] = [1, 2, 3];
const [TRAVEL, DINING, GAS] = [10, 11, 12];
const on = (...ids: number[]) => ids.map((id) => ({ id }));
let next = 1;
type Split = [envelope: number, amount: number, ...tags: number[]];
const buy = (date: string, tags: number[], splits: Split[], more: Partial<TaggedTransaction> = {}): TaggedTransaction => ({
  id: next++, date, name: "Shop", description: "SHOP", transaction_type: "expense",
  total_amount: Math.round(splits.reduce((sum, [, amount]) => sum + amount, 0) * 100) / 100,
  tags: on(...tags), splits: splits.map(([category_id, amount, ...tags]) => ({ category_id, amount, tags: on(...tags) })), ...more,
});

const hotel = buy("2026-06-12", [BEACH], [[TRAVEL, 400]]);
const dinner = buy("2026-06-13", [BEACH, KIDS], [[DINING, 60.1]]);
/** Gas for the trip, and a present that wasn't for it. */
const station = buy("2026-06-14", [], [[GAS, 40.2, BEACH], [DINING, 9.8, KIDS]]);
const refund = buy("2026-06-20", [BEACH], [[TRAVEL, 100]], { transaction_type: "income" });
const all = [hotel, dinner, station, refund];

describe("what a tag cost", () => {
  it("adds money out, takes away money back, and counts only the splits with the tag", () => {
    expect(costOf(all, [BEACH])).toEqual({
      spent: 50030, back: 10000, cost: 40030, count: 4, first: "2026-06-12", last: "2026-06-20",
      envelopes: [{ id: TRAVEL, cents: 30000 }, { id: DINING, cents: 6010 }, { id: GAS, cents: 4020 }],
    });
    expect(costOf(all, [KIDS])).toMatchObject({ cost: 6990, count: 2 });
  });
  it("has nothing to say about a tag nobody used", () => {
    expect(costOf(all, [99])).toEqual({ spent: 0, back: 0, cost: 0, count: 0, first: null, last: null, envelopes: [] });
  });
  it("can come out below zero", () => {
    expect(costOf([refund], [BEACH])).toMatchObject({ spent: 0, back: 10000, cost: -10000 });
  });
  it("lists money without an envelope, so the envelopes add up to the cost", () => {
    const loose = buy("2026-06-15", [BEACH], [[GAS, 20]], { total_amount: 25 });
    const bare = buy("2026-06-15", [BEACH], [], { total_amount: 7 });
    expect(costOf([loose, bare], [BEACH]).envelopes).toEqual([{ id: GAS, cents: 2000 }, { id: null, cents: 1200 }]);
  });
  it("keeps whole cents over many small purchases", () => {
    expect(costOf(Array.from({ length: 1000 }, () => buy("2026-01-01", [BEACH], [[GAS, 0.1]])), [BEACH]).cost).toBe(10000);
  });
  it("narrows to some days, both ends included", () => {
    expect(within(all, "2026-06-13", "2026-06-14")).toEqual([dinner, station]);
    expect(within(all, null, "2026-06-12")).toEqual([hotel]);
    expect(within(all, null, null)).toBe(all);
  });
});

describe("several tags together", () => {
  it("counts shared money once, and says how much is shared", () => {
    const { costs, together, shared } = compareTags(all, [BEACH, KIDS]);
    expect([costs.get(BEACH)!.cost, costs.get(KIDS)!.cost]).toEqual([40030, 6990]);
    expect(together.cost).toBe(41010);
    expect(shared).toEqual({ cents: 6010, count: 1 });
  });
  it("doesn't call two splits of one transaction shared", () => {
    expect(compareTags([station], [BEACH, KIDS])).toMatchObject({ together: { cost: 5000, count: 1 }, shared: { cents: 0, count: 0 } });
  });
  it("counts a whole transaction once when one of its splits has the other tag", () => {
    const mixed = buy("2026-06-14", [BEACH], [[GAS, 30, KIDS], [DINING, 20]]);
    expect(compareTags([mixed], [BEACH, KIDS])).toMatchObject({ together: { cost: 5000 }, shared: { cents: 3000, count: 1 } });
  });
  it("shares nothing when no transaction has both", () => {
    expect(compareTags([hotel, buy("2026-07-01", [CABIN], [[TRAVEL, 5]])], [BEACH, CABIN]).shared).toEqual({ cents: 0, count: 0 });
  });
  it("still counts a shared refund", () => {
    expect(compareTags([buy("2026-06-14", [BEACH, KIDS], [[GAS, 30]], { transaction_type: "income" })], [BEACH, KIDS]).shared).toEqual({ cents: -3000, count: 1 });
  });
});

describe("what makes two tags differ", () => {
  const trip = (...splits: Split[]) => costOf([buy("2026-06-12", [BEACH], splits)], [BEACH]);
  it("names the envelope behind most of it, whichever cost more", () => {
    const [far, near] = [trip([TRAVEL, 900], [DINING, 200]), trip([TRAVEL, 300], [DINING, 190])];
    expect(mainDifference(far, near)).toEqual({ id: TRAVEL, cents: 60000 });
    expect(mainDifference(near, far)).toEqual({ id: TRAVEL, cents: -60000 });
  });
  it("says nothing when no envelope stands out, or they cost the same", () => {
    expect(mainDifference(trip([TRAVEL, 200], [DINING, 200], [GAS, 200]), trip([TRAVEL, 100], [DINING, 100], [GAS, 100]))).toBeNull();
    expect(mainDifference(trip([TRAVEL, 100]), trip([DINING, 100]))).toBeNull();
  });
});

describe("what a tag may have missed", () => {
  it("lists spending without it, and leaves out refunds and money that only moved", () => {
    const TRANSFER = 90;
    const snack = buy("2026-06-13", [KIDS], [[DINING, 5]]);
    const moved = buy("2026-06-13", [], [[TRANSFER, 500]]);
    const unsorted = buy("2026-06-13", [], [], { total_amount: 12 });
    expect(withoutTag([...all, snack, moved, unsorted], BEACH, new Set([TRANSFER]))).toEqual([snack, unsorted]);
  });
  it("counts days back across months", () => {
    expect(dateBefore("2026-03-01", 1)).toBe("2026-02-28");
  });
});

describe("before merging", () => {
  it("says how many move, how many already have both, and the cost after", () => {
    const preview = previewMerge(all, KIDS, BEACH);
    expect(preview).toMatchObject({ moving: 2, both: 2, before: { cost: 40030 }, after: { cost: 41010 } });
    expect(preview.after.cost).toBe(compareTags(all, [BEACH, KIDS]).together.cost);
  });
  it("leaves the transactions as they were", () => {
    const copy = structuredClone(all);
    previewMerge(all, KIDS, BEACH);
    expect(all).toEqual(copy);
  });
});

describe("when it happened", () => {
  const spread = (...dates: string[]) => entriesFor(dates.map((date) => buy(date, [BEACH], [[GAS, 1]])), [BEACH]);
  it("finds the trip and leaves out the early booking", () => {
    expect(busiestStretch(spread("2026-03-02", "2026-06-12", "2026-06-13", "2026-06-16", "2026-06-19"))).toEqual({ start: "2026-06-12", end: "2026-06-19", days: 8, count: 4 });
  });
  it("doesn't guess for a tag that never ends, or one with too little to go on", () => {
    expect(busiestStretch(spread("2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"))).toBeNull();
    expect(busiestStretch(spread("2026-06-12", "2026-06-13"))).toBeNull();
    expect(busiestStretch(spread("2026-06-12", "2026-06-12", "2026-06-12"))).toBeNull();
    expect(busiestStretch([])).toBeNull();
  });
  it("shows days, months or years, with the empty ones", () => {
    expect(costOverTime(spread("2026-02-27", "2026-03-01"))).toEqual({ unit: "day", bars: [{ key: "2026-02-27", cents: 100 }, { key: "2026-02-28", cents: 0 }, { key: "2026-03-01", cents: 100 }] });
    expect(costOverTime(spread("2025-11-30", "2026-02-01"))).toMatchObject({ unit: "month", bars: [{ key: "2025-11" }, { key: "2025-12", cents: 0 }, { key: "2026-01" }, { key: "2026-02" }] });
    expect(costOverTime(spread("2022-06-01", "2026-02-01")).bars.map(({ key }) => key)).toEqual(["2022", "2023", "2024", "2025", "2026"]);
    expect(costOverTime([]).bars).toEqual([]);
  });
  it("writes dates the short way", () => {
    expect(dateSpan("2026-06-12", "2026-06-12")).toBe("Jun 12, 2026");
    expect(dateSpan("2026-06-12", "2026-06-19")).toBe("Jun 12 – 19, 2026");
    expect(dateSpan("2026-06-12", "2026-07-01")).toBe("Jun 12 – Jul 1, 2026");
    expect(dateSpan("2025-12-30", "2026-01-02")).toBe("Dec 30, 2025 – Jan 2, 2026");
    expect([barLabel("2026-06-12", "day"), barLabel("2026-06", "month"), barLabel("2026", "year")]).toEqual(["Jun 12", "Jun 2026", "2026"]);
  });
});
