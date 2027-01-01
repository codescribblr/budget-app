import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/reports/spending-history/route";
import type { SpendingLedger } from "../spending-history/ledger";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), active: vi.fn(), premium: vi.fn() }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: mocks.active }));
vi.mock("@/lib/subscription-utils", () => ({ getUserSubscription: vi.fn(), isPremiumUser: mocks.premium }));

const rows = vi.fn();
const supabase = createClient("https://history-test.example", "test-key", { global: { fetch: rows } });
const read = (query = "asOf=2027-01-15&months=2") => GET(new NextRequest(`http://localhost/api/reports/spending-history?${query}`));
const bought = { id: 5, date: "2026-12-04", total_amount: 20, transaction_type: "expense", description: "STORE 12", credit_card_id: 3, splits: [{ category_id: 1, amount: 20 }] };

let flag = true, pages: (offset: string | null) => Response;
beforeEach(() => {
  flag = true;
  pages = () => Response.json([bought]);
  mocks.active.mockReset().mockResolvedValue(19);
  mocks.auth.mockReset().mockResolvedValue({ supabase });
  mocks.premium.mockReset().mockReturnValue(true);
  rows.mockReset().mockImplementation(async (input: string) => {
    const url = new URL(input), table = url.pathname.split("/").at(-1);
    if (table === "user_feature_flags") return Response.json([{ enabled: flag }]);
    if (table === "categories") return Response.json([{ id: 1, name: "Food", monthly_amount: 50, current_balance: 20, created_at: "2026-01-01T00:00:00Z" }]);
    if (url.searchParams.get("select") === "date") return Response.json([{ date: "2023-05-09" }]);
    return pages(url.searchParams.get("offset"));
  });
});

it("reads every page of this budget's months, and when its history began", async () => {
  pages = (offset) => Response.json(offset === "1000" ? [{ ...bought, id: 2000 }] : Array.from({ length: 1000 }, (_, i) => ({ ...bought, id: i + 1 })));
  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  const ledger: SpendingLedger = await response.json();
  expect(ledger).toMatchObject({ budgetId: 19, asOf: "2027-01-15", months: ["2026-11", "2026-12", "2027-01"], recorded: { first: "2023-05-09", latest: "2026-12-04", counts: [0, 1001, 0] } });
  expect(ledger.entries).toHaveLength(1001);
  const urls = rows.mock.calls.map(([input]) => new URL(input));
  for (const url of urls) {
    const field = url.pathname.endsWith("/transactions") ? "budget_account_id" : "account_id";
    expect(url.searchParams.get(field)).toBe("eq.19");
  }
  const page = urls.find((url) => url.searchParams.get("offset") === "1000")!.searchParams;
  expect(page.getAll("date")).toEqual(["gte.2026-11-01", "lte.2027-01-15"]);
  expect(page.get("merchant_groups.account_id")).toBe("eq.19");
});

it("fails the whole read instead of leaving months out", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  pages = (offset) => (offset === "1000" ? Response.json({ message: "sensitive detail" }, { status: 400 }) : Response.json(Array(1000).fill(bought)));
  const response = await read();
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain("sensitive");
  spy.mockRestore();
});

it.each([[false, true], [true, false]])("reads no transactions when premium is %s and the feature is %s", async (premium, on) => {
  mocks.premium.mockReturnValue(premium);
  flag = on;
  expect((await read()).status).toBe(403);
  expect(rows.mock.calls.every(([input]) => String(input).includes("user_feature_flags"))).toBe(true);
});

it.each(["", "asOf=2027-02-30", "asOf=2027-01-15&months=25", "asOf=2027-01-15&months=0", "asOf=2027-01-15&months=1.5"])("turns away bad dates: %s", async (query) => {
  expect((await read(query)).status).toBe(400);
  expect(mocks.auth).not.toHaveBeenCalled();
});

it("turns away someone who's signed out or has no budget open", async () => {
  mocks.active.mockResolvedValueOnce(null);
  expect((await read()).status).toBe(400);
  mocks.auth.mockRejectedValueOnce(new Error("Unauthorized"));
  expect((await read()).status).toBe(401);
});
