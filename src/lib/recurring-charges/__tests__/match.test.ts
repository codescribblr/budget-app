import { describe, expect, it } from "vitest";
import { matchSaved, type SavedItem } from "../match";
import { carryOver, type OldItemToFind } from "../old-system";
import type { Purchase, Stream } from "../types";

let id = 100;
const stream = (key: string, cents: number[], merchantKey = "g1", ids?: number[]): Stream => ({
  key, fact: null, rhythm: "monthly", rhythmSure: true, price: "fixed",
  purchases: cents.map((amount, i): Purchase => ({
    id: ids?.[i] ?? id++, date: `2026-0${i + 1}-05`, merchant: "Mint Mobile", merchantKey, description: "MINT MOBILE", cents: amount, envelope: null, paidFrom: null,
  })),
} as Stream);
const saved = (item: Partial<SavedItem> & { id: number }): SavedItem => ({ searchKey: "", choice: null, payments: [], ...item });

describe("finding a saved item in a new search", () => {
  it("goes by the payments, even when the search swaps two names", () => {
    const streams = [stream("mint", [1500, 1500], "g1", [1, 2]), stream("mint-2", [3000, 3000], "g1", [3, 4])];
    const found = matchSaved(streams, [saved({ id: 1, searchKey: "mint", choice: "hide", payments: [3] }), saved({ id: 2, searchKey: "mint-2", payments: [1, 2] })]);
    expect([...found].map(([key, item]) => [key, item.id])).toEqual([["mint", 2], ["mint-2", 1]]);
  });
  it("gives one saved item to only the result with the most of its payments", () => {
    const streams = [stream("a", [1, 1], "g1", [1, 2]), stream("b", [1, 1, 1], "g1", [3, 4, 5])];
    const found = matchSaved(streams, [saved({ id: 1, payments: [1, 3, 4, 5] })]);
    expect([...found.keys()]).toEqual(["b"]);
  });
  it("goes by name only when every payment is gone, as after restoring a backup", () => {
    const streams = [stream("mint", [1500], "g1", [9])];
    expect(matchSaved(streams, [saved({ id: 1, searchKey: "mint" })]).get("mint")?.id).toBe(1);
    expect(matchSaved(streams, [saved({ id: 1, searchKey: "mint", payments: [1] })]).size).toBe(0);
  });
});

describe("bringing old choices over", () => {
  const old = (item: Partial<OldItemToFind>): OldItemToFind => ({
    id: id++, name: "Mint Mobile", cents: 1500, frequency: "monthly", status: "confirmed", remind: true, userId: "sam", merchantKey: "g1", payments: [], ...item,
  });
  const cheap = stream("cheap", [1500, 1500], "g1", [1, 2]);
  const pricey = stream("pricey", [4500, 4500], "g1", [3, 4]);
  it("goes by the payments it had", () => {
    const item = old({ cents: 4500, payments: [1] });
    expect(carryOver([item], [cheap, pricey])).toEqual(new Map([["cheap", item]]));
  });
  it("otherwise needs the same merchant at about the same price", () => {
    const item = old({ cents: 4000 });
    expect(carryOver([item], [cheap, pricey])).toEqual(new Map([["pricey", item]]));
    expect(carryOver([old({ cents: 9000 }), old({ merchantKey: "g2" }), old({ merchantKey: null })], [cheap, pricey]).size).toBe(0);
  });
  it("leaves guesses behind, and something kept beats something dismissed", () => {
    const kept = old({ payments: [1] });
    expect(carryOver([old({ status: "dismissed", payments: [2] }), old({ status: "suggested", payments: [3] }), kept], [cheap, pricey])).toEqual(new Map([["cheap", kept]]));
  });
});
