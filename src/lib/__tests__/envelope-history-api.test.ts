import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/new/envelope-history/route";
import type { PlanningHistory } from "../envelope-planning-history";

const auth = vi.hoisted(() => vi.fn());
const active = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: auth }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: active }));

const rows = vi.fn();
const client = createClient("https://history-test.example", "test-key", {
  global: { fetch: rows },
});
const read = (query = "budgetId=19&month=2028-02") =>
  GET(new NextRequest("http://localhost/api/new/envelope-history?" + query));
const category = { id: 1, created_at: "2027-02-01T12:00:00Z", prior: [] };
const split = {
  category_id: 1, transaction_id: 25, amount: "0.01",
  transactions: { description: "Store", transaction_type: "expense", date: "2027-09-10", budget_account_id: 19 },
};
const ledger = (url: URL) => url.pathname.endsWith("/transaction_splits");

beforeEach(() => {
  rows.mockReset();
  active.mockReset().mockResolvedValue(19);
  auth.mockReset().mockResolvedValue({ user: { id: "owner" }, supabase: client });
});

it("reads every page with budget and date filters, preserving portions across page boundaries", async () => {
  rows.mockImplementation(async (input: string) => {
    const url = new URL(input);
    if (!ledger(url)) return Response.json([
      category, { ...category, id: 2 }, { ...category, id: 3, is_archived: true },
      { ...category, id: 4, is_system: true }, { ...category, id: 5, is_buffer: true },
    ]);
    return Response.json(url.searchParams.get("offset") === "1000" ? [
      { ...split, amount: "0.13" },
      { ...split, category_id: 2, amount: "3.99" },
      { ...split, category_id: 3 }, { ...split, category_id: 4 }, { ...split, category_id: 5 },
      { ...split, category_id: 6 },
      { ...split, transactions: { ...split.transactions, description: "Elsewhere", budget_account_id: 25 } },
      { ...split, transaction_id: 30, transactions: { ...split.transactions, date: "2028-02-29", transaction_type: "income" } },
    ] : Array(1000).fill(split));
  });
  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  const data: PlanningHistory = await response.json();
  expect(data).toMatchObject({ budgetId: 19, userId: "owner" });
  expect(Object.keys(data.envelopes)).toEqual(["1", "2"]);
  expect(data.envelopes[1].history[7]).toEqual([
    { id: 25, date: 10, kind: "expense", amount: -10.13, label: "Store" },
  ]);
  expect(data.envelopes[2].history[7]).toMatchObject([{ amount: -3.99 }]);
  expect(data.envelopes[1].history[12]).toMatchObject([{ id: 30, date: 29, amount: 0.01, kind: "credit" }]);
  const urls = rows.mock.calls.map(([input, init]) => {
    expect(init.method).toBe("GET");
    return new URL(input);
  });
  const categories = urls.find((url) => url.pathname.endsWith("/categories"))!.searchParams;
  expect(categories.get("account_id")).toBe("eq.19");
  expect(categories.get("prior.transactions.budget_account_id")).toBe("eq.19");
  expect(categories.get("prior.transactions.date")).toBe("lt.2027-02-01");
  expect(categories.get("prior.limit")).toBe("1");
  const pages = urls.filter(ledger);
  expect(pages.map((url) => url.searchParams.get("offset"))).toEqual(["0", "1000"]);
  for (const { searchParams } of pages) {
    expect(searchParams.get("transactions.budget_account_id")).toBe("eq.19");
    expect(searchParams.getAll("transactions.date")).toEqual(["gte.2027-02-01", "lte.2028-02-29"]);
    expect(searchParams.get("order")).toBe("id.asc");
  }
});

it("fails the whole read if the next page is unavailable", async () => {
  rows.mockImplementation(async (input: string) => {
    const url = new URL(input);
    if (!ledger(url)) return Response.json([category]);
    if (url.searchParams.get("offset") === "1000")
      return Response.json({ message: "sensitive detail" }, { status: 400 });
    return Response.json(Array(1000).fill(split));
  });
  const response = await read();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Couldn’t load spending history. Please try again." });
});

it("rejects invalid months, missing or changed budgets and signed-out reads before querying", async () => {
  expect((await read("budgetId=19&month=2027-13")).status).toBe(400);
  expect((await read("month=2027-01")).status).toBe(409);
  const mismatch = await read("budgetId=125&month=2027-01");
  expect(mismatch.status).toBe(409);
  expect(await mismatch.json()).toMatchObject({ code: "BUDGET_CHANGED" });
  active.mockResolvedValueOnce(null);
  expect((await read()).status).toBe(403);
  auth.mockRejectedValueOnce(new Error("Unauthorized"));
  expect((await read()).status).toBe(401);
  expect(rows).not.toHaveBeenCalled();
});
