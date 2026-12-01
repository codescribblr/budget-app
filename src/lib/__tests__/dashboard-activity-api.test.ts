import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/new/dashboard-activity/route";

const auth = vi.hoisted(() => vi.fn());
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
  auth.mockReset().mockResolvedValue({ supabase: client });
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
  fetchRows
    .mockResolvedValueOnce(Response.json(Array(1000).fill(row)))
    .mockResolvedValueOnce(
      Response.json([
        {
          ...row,
          date: "2026-12-01",
          description: "PAYROLL",
          transaction_type: "income",
        },
      ]),
    );
  const response = await read("accountId=19&today=2026-12-01");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    paycheckDate: "2026-12-01",
    expectedSpending: {},
    accountCounts: { "account-4": 1001 },
  });
  const urls = fetchRows.mock.calls.map(([url]) => new URL(url));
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
});
