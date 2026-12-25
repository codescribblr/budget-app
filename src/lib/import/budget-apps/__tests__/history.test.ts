import { afterEach, describe, expect, it, vi } from "vitest";
import { historyRows, sendHistory, suggestTargets } from "../history";
import { historyInput } from "../history-input";
import { fingerprint, readOldBudget, type OldBudget } from "../read";
import { openOldBudget } from "../tables";
import { csv, file, ynabZip } from "./fixtures";

const read = async (...files: File[]) => readOldBudget((await openOldBudget(files))!);
const targets = (budget: OldBudget, names: Record<string, number> = {}) => ({ categories: new Map([...budget.categories.values()].filter((item) => names[item.name]).map((item) => [item.key, names[item.name]])), accounts: new Map([["Everyday Checking", { id: 5, card: false }], ["Rewards Visa", { id: 9, card: true }]]) });
afterEach(() => vi.unstubAllGlobals());

describe("history from another app", () => {
  it("only builds rows the server accepts", async () => {
    const budget = await read(ynabZip()), rows = historyRows(budget, targets(budget, { Groceries: 77 })), parsed = historyInput.safeParse({ budgetId: 1, importId: "3f0e3a52-6f0c-4d8b-9a51-0a1b2c3d4e5f", app: budget.app, rows });
    expect(parsed.error?.issues ?? []).toEqual([]);
  });
  it("never mistakes two different rows for one", () => {
    // A 32-bit hash repeats itself several times in a list this long.
    const seen = new Set(Array.from({ length: 200_000 }, (_, index) => fingerprint(`2026-01-01\nStore\n${index}`)));
    expect(seen.size).toBe(200_000);
    expect(fingerprint("2026-01-01\nStore\n5")).toBe(fingerprint("2026-01-01\nStore\n5"));
  });
  it("knows a row again after its category or note changed in the old app", async () => {
    const extra = { date: "2026-08-02", payee: "Big Store", group: "Everyday", amount: -40 };
    const [first, second] = await Promise.all([read(ynabZip([{ ...extra, category: "Groceries" }])), read(ynabZip([{ ...extra, category: "Takeout", memo: "it was lunch" }]))]);
    expect(second.transactions.map((row) => row.hash).sort()).toEqual(first.transactions.map((row) => row.hash).sort());
  });
  it("matches old categories to the envelopes they became", async () => {
    const budget = await read(ynabZip()), now = { categories: [{ id: 1, name: "Rent" }, { id: 2, name: "Eating out" }, { id: 3, name: "Food" }], accounts: [{ id: 4, name: "Joint checking" }], cards: [{ id: 5, name: "Rewards Visa" }] };
    const key = (name: string) => [...budget.categories.values()].find((item) => item.name === name)!.key;
    const saved = { app: "ynab", count: 1, links: [{ old: key("Restaurants"), envelope: "Eating out" }, { old: key("Takeout"), envelope: "Eating out" }], accounts: [{ old: "Everyday Checking", name: "Joint checking", card: false }] };
    const found = suggestTargets(budget, now, saved);
    expect([found.categories.get(key("🏠 Rent") ?? ""), found.categories.get(key("Restaurants")), found.categories.get(key("Takeout"))]).toEqual([1, 2, 2]);
    expect([found.accounts.get("Everyday Checking"), found.accounts.get("Rewards Visa"), found.accounts.get("Rainy Day Savings")]).toEqual([{ id: 4, card: false }, { id: 5, card: true }, undefined]);
    // Someone who set up long ago has no saved links, so a close enough kind is offered instead.
    expect(suggestTargets(budget, now, null).categories.get(key("Restaurants"))).toBe(2);
  });
  it("gives every transaction a home, and every split its full amount", async () => {
    const budget = await read(ynabZip([{ date: "2026-08-02", payee: "Big Store", group: "Everyday", category: "Groceries", amount: -40, memo: "Split (1/2) party" }, { date: "2026-08-02", payee: "Big Store", group: "Fun", category: "Pottery", amount: -10, memo: "Split (2/2)" }]));
    const rows = historyRows(budget, targets(budget, { Groceries: 77 }));
    expect(rows).toHaveLength(budget.transactions.length);
    for (const row of rows) expect(Math.round(row.splits.reduce((sum, split) => sum + split.amount, 0) * 100)).toBe(Math.round(row.amount * 100));
    const store = rows.find((row) => row.description === "Big Store")!;
    expect(store.splits).toEqual([{ categoryId: 77, amount: 40 }, { archive: "Pottery", amount: 10 }]);
    // A private note stays with the original row. Descriptions feed a merchant list every customer shares.
    expect(store.description).not.toContain("party");
    expect(JSON.stringify(store.original)).toContain("party");
    expect(rows.find((row) => row.description === "Acme Payroll")).toMatchObject({ type: "income", accountId: 5, splits: [{ system: "income", amount: 2100 }] });
    expect(rows.find((row) => row.description.startsWith("Transfer :") && row.cardId === 9)!.splits[0]).toMatchObject({ system: "transfer" });
  });
  it("keeps same-named categories apart and joins parts that now share an envelope", async () => {
    const line = (group: string, category: string, amount: string, memo = "") => ["Checking", "", "08/01/2026", "Store", `${group}: ${category}`, group, category, memo, amount, "$0.00", "Cleared"];
    const budget = await read(file("Register.csv", csv([["Account", "Flag", "Date", "Payee", "Category Group/Category", "Category Group", "Category", "Memo", "Outflow", "Inflow", "Cleared"], line("Auto", "Insurance", "$5.00"), line("Health", "Insurance", "$6.00"), line("Food", "Snacks", "$1.10", "Split (1/2)"), line("Food", "Drinks", "$2.20", "Split (2/2)"), ["Checking", "", "08/02/2026", "Mystery", "", "", "", "", "$3.00", "$0.00", "Cleared"]])));
    const rows = historyRows(budget, { ...targets(budget, { Snacks: 3, Drinks: 3 }), accounts: new Map() });
    expect(rows.map((row) => row.splits)).toEqual([[{ archive: "Auto: Insurance", amount: 5 }], [{ archive: "Health: Insurance", amount: 6 }], [{ categoryId: 3, amount: 3.3 }], [{ archive: "No category", amount: 3 }]]);
  });
  it("sends pieces in order, adds up the answers, and stops cleanly", async () => {
    const budget = await read(ynabZip()), rows = historyRows(budget, targets(budget)), seen: number[] = [];
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => { calls++; const body = JSON.parse(String(init.body)); return Response.json({ added: body.rows.length, already: 0, matched: 0, archived: [] }); }));
    const many = Array.from({ length: 3 }, (_, round) => rows.map((row) => ({ ...row, hash: row.hash + round }))).flat();
    expect((await sendHistory(many, { budgetId: 1, app: "ynab", importId: "x", onProgress: (done) => seen.push(done) })).added).toBe(many.length);
    expect(seen.at(-1)).toBe(many.length);
    expect(calls).toBe(Math.ceil(many.length / 250));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await expect(sendHistory(rows, { budgetId: 1, app: "ynab", importId: "x" })).rejects.toMatchObject({ done: 0 });
  });
});
