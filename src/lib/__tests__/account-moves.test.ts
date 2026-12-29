import { describe, expect, it } from "vitest";
import { namesOf, pickKey, picksFrom, readPicks, whyNoUndo, withSuggestions, type MoveOptions } from "../account-moves";

const item = (id: number) => ({ id, name: `Item ${id}`, amount: 0 });
const options: MoveOptions = {
  accounts: [1, 2].map((id) => ({ ...item(id), counted: true })),
  cards: [{ ...item(1), counted: true }],
  loans: [{ ...item(1), asset: 5 }, { ...item(2), asset: null }],
  income: [{ ...item(7), asset: 5 }],
  assets: [item(5), item(6)],
  checks: [],
  envelopes: [10, 11, 12, 13].map((id) => ({ ...item(id), archived: false })),
  usage: [
    // Half and half this year, so it goes along with either one.
    { envelope: 10, account: 1, card: null, ever: 90, recent: 5 },
    { envelope: 10, account: 2, card: null, ever: 5, recent: 5 },
    // Only the old ones were on account 1, so this year decides.
    { envelope: 11, account: 1, card: null, ever: 50, recent: 0 },
    { envelope: 11, account: 2, card: null, ever: 3, recent: 3 },
    // Nothing this year, so all of them count. Ones with no account say nothing.
    { envelope: 12, account: null, card: 1, ever: 4, recent: 0 },
    { envelope: 12, account: null, card: null, ever: 40, recent: 40 },
    // An envelope that isn't offered, such as the one for transfers.
    { envelope: 99, account: 1, card: null, ever: 9, recent: 9 },
  ],
};
const ticks = (...entries: [string, boolean][]) => {
  const { picked, suggested } = withSuggestions(options, new Map(entries));
  return { picked: [...picked].sort(), suggested: [...suggested].sort() };
};

describe("what goes along", () => {
  it("suggests nothing on its own", () => expect(ticks()).toEqual({ picked: [], suggested: [] }));
  it("ticks an envelope used at least half the time with what's going", () => {
    expect(ticks(["accounts:1", true])).toEqual({ picked: ["accounts:1", "envelopes:10"], suggested: ["envelopes:10"] });
    expect(ticks(["accounts:2", true]).suggested).toEqual(["envelopes:10", "envelopes:11"]);
    expect(ticks(["cards:1", true]).suggested).toEqual(["envelopes:12"]);
  });
  it("keeps a property with its loan and income, starting from any of them", () => {
    const together = ["assets:5", "income:7", "loans:1"];
    for (const key of together) expect(ticks([key, true]).picked).toEqual(together);
    expect(ticks(["loans:2", true]).picked).toEqual(["loans:2"]);
  });
  it("lets the person's own choice win, and doesn't follow what they left out", () => {
    expect(ticks(["accounts:1", true], ["envelopes:10", false])).toEqual({ picked: ["accounts:1"], suggested: ["envelopes:10"] });
    // Without the property, nothing ties the income to the loan.
    expect(ticks(["loans:1", true], ["assets:5", false]).picked).toEqual(["loans:1"]);
  });
});

describe("picks", () => {
  it("reads a request and turns down anything else", () => {
    expect(readPicks({ accounts: [3, 1, 3], transactions: [8] })).toEqual({ accounts: [1, 3], cards: [], loans: [], assets: [], envelopes: [], income: [], checks: [], transactions: [8] });
    for (const bad of [null, "all", { accounts: "1" }, { accounts: [0] }, { cards: ["1"] }, { loans: [1.5] }, { checks: [null] }]) expect(readPicks(bad)).toBeNull();
  });
  it("goes from ticks to ids by kind", () => {
    const picks = picksFrom(new Set([pickKey("envelopes", 12), pickKey("envelopes", 4), pickKey("checks", 2)]), [31, 30]);
    expect(picks).toMatchObject({ accounts: [], envelopes: [4, 12], checks: [2], transactions: [30, 31] });
  });
});

it("names a few and counts the rest", () => {
  expect([1, 2, 3, 4, 5].map((many) => namesOf(["A", "B", "C", "D", "E"].slice(0, many)))).toEqual(["A", "A and B", "A, B and C", "A, B and 2 more", "A, B and 3 more"]);
  expect(namesOf([])).toBe("");
});

describe("why a move can't be undone", () => {
  it("says what was changed", () => {
    expect(whyNoUndo({ problem: "edited", edited: {
      transactions: { changed: { count: 1200, names: ["Shop"] }, deleted: { count: 1, names: ["Shop"] } }, goals: { changed: { count: 1, names: ["Roof"] } },
      accounts: { deleted: { count: 1, names: ["Oak checking"] } }, categories: { changed: { count: 5, names: ["Repairs", "Taxes", "Cleaning"] } },
    } }, "Rentals")).toEqual([
      "1,200 transactions that moved were changed since.",
      "1 transaction that moved was deleted since.",
      "1 goal that moved was changed since.",
      "Oak checking was deleted since.",
      "Repairs, Taxes, Cleaning and 2 more were changed since.",
    ]);
  });
  it("says so when some of it moved on", () => expect(whyNoUndo({ problem: "later" }, "Rentals")).toEqual(["A newer move is in the way. Undo that one first, then this one."]));
  it("says what's using it, starting with what the person can fix", () => {
    expect(whyNoUndo({ problem: "used", links: { "transactions.account_id": 2, "transaction_splits.category_id.transaction_id": 2, "plaid_items.mappings": 1 } }, "Rentals")).toEqual([
      "A bank is connected in Rentals to an account that moved. Disconnect it there first.",
      "There are new transactions on an account that moved.",
      "New transactions use an envelope that moved.",
    ]);
    expect(whyNoUndo({ problem: "used", links: { "something_new.account_id": 1 } }, "Rentals")).toEqual(["Something added since uses what moved."]);
    expect(whyNoUndo({ problem: "used", links: {} }, "Rentals")).toHaveLength(1);
  });
});
