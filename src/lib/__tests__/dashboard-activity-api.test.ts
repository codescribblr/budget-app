import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/new/dashboard-activity/route";

const auth = vi.hoisted(() => vi.fn());
const usage = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: () => ({ rpc: usage }) }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: auth }));
vi.mock("@/lib/account-context", () => ({
  getActiveAccountId: async () => 19,
}));
const fetchRows = vi.fn();
const client = createClient("https://dashboard-test.example", "test-key", {
  global: { fetch: fetchRows },
});
const read = (query: string) =>
  GET(new NextRequest("http://localhost/api/new/dashboard-activity?" + query));

beforeEach(() => {
  fetchRows.mockReset();
  auth.mockReset().mockResolvedValue({ supabase: client, user: { id: "me" } });
  usage.mockReset().mockResolvedValue({ data: [{ category_id: 3, name: "Gas", purchases: 4, looks: 2 }], error: null });
});
it("bounds the ledger query to this budget and calendar window and reads the last page", async () => {
  const row = {
    date: "2026-11-20",
    description: "Gas",
    total_amount: 20,
    account_id: 4,
    credit_card_id: null,
    transaction_type: "expense",
    splits: [],
  };
  const paycheck = { ...row, date: "2026-12-01", description: "PAYROLL", transaction_type: "income" };
  fetchRows.mockImplementation(async (input: string) => {
    const url = new URL(input);
    const table = url.pathname.split("/").pop();
    if (table === "transactions") return Response.json(url.searchParams.get("offset") === "1000" ? [paycheck] : Array(1000).fill(row));
    if (table === "queued_imports") return new Response(null, { headers: { "content-range": "0-1/2" } });
    if (table === "accounts") return Response.json([{ id: 4, updated_at: "2026-11-28T12:00:00Z" }]);
    return Response.json(table === "envelope_pins" ? [{ category_id: 3 }] : []);
  });
  const response = await read("accountId=19&today=2026-12-01");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    paycheckDate: "2026-12-01",
    expectedSpending: {},
    accountCounts: { "account-4": 1001 },
    latestPurchase: "2026-11-20",
    missed: { "account-4": 2000 },
    waiting: 2,
    used: [{ id: 3, purchases: 4, looks: 2 }],
    pinned: [3],
    // Most of a page of $20 purchases, all on the 20th, so November isn't a full month to compare with.
    spending: [
      { month: "2026-09", full: false, total: 0, envelopes: {} },
      { month: "2026-10", full: false, total: 0, envelopes: {} },
      { month: "2026-11", full: false, total: 2_000_000, envelopes: {} },
      { month: "2026-12", full: false, total: 0, envelopes: {} },
    ],
  });
  expect(usage).toHaveBeenCalledWith("usage_envelopes", { p_user: "me", p_budget: 19, p_days: 90 });
  const all = fetchRows.mock.calls.map(([url]) => new URL(url));
  const asked = (table: string, column: string) => all.find(({ pathname }) => pathname.endsWith("/" + table))?.searchParams.get(column);
  expect(asked("queued_imports", "account_id")).toBe("eq.19");
  expect(asked("accounts", "account_id")).toBe("eq.19");
  expect(asked("credit_cards", "account_id")).toBe("eq.19");
  expect(asked("envelope_pins", "user_id")).toBe("eq.me");
  expect(asked("envelope_pins", "categories.account_id")).toBe("eq.19");
  const urls = all.filter(({ pathname }) => pathname.endsWith("/transactions"));
  expect(urls).toHaveLength(2);
  for (const url of urls) {
    expect(url.pathname).toContain("/transactions");
    expect(url.searchParams.get("budget_account_id")).toBe("eq.19");
    expect(url.searchParams.getAll("date")).toEqual([
      "gte.2026-09-01",
      "lte.2026-12-01",
    ]);
    expect(url.searchParams.get("order")).toBe("id.asc");
  }
  expect(urls[1].searchParams.get("offset")).toBe("1000");
});
it("rejects a stale budget, bad date, or expired session before loading rows", async () => {
  expect((await read("accountId=20&today=2026-12-01")).status).toBe(409);
  expect((await read("accountId=19&today=2026-11-31")).status).toBe(400);
  auth.mockRejectedValueOnce(new Error("Unauthorized"));
  expect((await read("accountId=19&today=2026-12-01")).status).toBe(401);
  expect(fetchRows).not.toHaveBeenCalled();
  expect(usage).not.toHaveBeenCalled();
});
