import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readApp } from "../../../../scripts/generate-app-words.mjs";
import { know, type AppWords } from "../known";

// The real list, made from the app's code the same way a build does it.
const app = readApp(process.cwd()) as AppWords;
const known = know(app);
const labels = [...app.words, ...app.parts.map((part) => part.join("…"))];

describe("the list of our own words", () => {
  it("has every page and every address, without anyone adding them", () => {
    for (const page of ["/new", "/new/budget/[id]", "/new/imports/[batchId]", "/transactions", "/help/features/accounts"]) expect(app.pages).toContain(page);
    for (const send of ["/api/transfers/envelopes", "/api/goals/[id]", "/api/transactions"]) expect(app.sends).toContain(send);
  });

  it("has the words on buttons, and fits what the database accepts", () => {
    expect(labels.length).toBeGreaterThan(1_000);
    for (const word of ["Move money", "Save", "Cancel", "Transactions"]) expect(app.words).toContain(word);
    expect(labels.filter((label) => !known.isLabel(label) || label.length > 80 || /[$€£¥@]|\d{4}|\d[.,]\d/.test(label))).toEqual([]);
    expect([...app.pages, ...app.sends].filter((address) => address.length > 150 || /\/\d+(\/|$)|\d{5}/.test(address) || !/^\/[A-Za-z0-9_./[\]-]*$/.test(address))).toEqual([]);
  });

  it("leaves out the envelopes we suggest to new people", () => {
    const suggested = [...readFileSync(join(process.cwd(), "src/lib/setup/catalog.ts"), "utf8").matchAll(/name: "([^"]+)"/g)].map(([, name]) => name);
    expect(suggested.length).toBeGreaterThan(20);
    for (const name of [...suggested, "Groceries", "Rent"]) expect(known.isLabel(name), name).toBe(false);
  });
});

describe("matching", () => {
  const small = know({
    pages: ["/", "/new", "/new/imports/[batchId]", "/new/imports/history", "/new/budget/[id]"], sends: ["/api/goals/[id]", "/api/accounts/[id]/members/[userId]"],
    words: ["Move money", "Saving…"], parts: [["Edit ", ""], ["Import ", " purchases"], ["", " left of ", ""], ["Edit ", " goal"]],
  });

  it("turns an address into its page and number, and drops the rest", () => {
    expect(small.page("/new/budget/42/")).toEqual({ path: "/new/budget/[id]", item: 42 });
    expect(small.page("/new/imports/history")).toEqual({ path: "/new/imports/history" });
    expect(small.page("/new/imports/Sample%20Bank%20July.csv")).toEqual({ path: "/new/imports/[batchId]" });
    expect(small.page("/new/budget/42.50")).toEqual({ path: "/new/budget/[id]" });
    expect(small.page("/")).toEqual({ path: "/" });
    expect(small.send("/api/accounts/7/members/00000000-0000-4000-8000-000000000001")).toEqual({ path: "/api/accounts/[id]/members/[userId]", item: 7 });
    expect(small.page("/new/unheard-of")).toBeNull();
  });

  it("finds our words and swaps what was filled in for a gap", () => {
    expect(small.label(["Groceries", "$42.50", "  Move\n money "])).toBe("Move money");
    expect(small.label(["Edit Groceries"])).toBe("Edit …");
    expect(small.label(["Edit Trip to Rome goal"])).toBe("Edit … goal");
    expect(small.label(["Import 12 purchases"])).toBe("Import … purchases");
    expect(small.label(["$42.50 left of $300.00"])).toBe("… left of …");
    for (const text of ["Groceries", "Corner Market", "$42.50", "move money to Sam", "", "Edit"]) expect(small.label([text]), text).toBeUndefined();
  });
});
