import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ access: vi.fn(), active: vi.fn(), rpc: vi.fn(), rows: vi.fn(), eq: vi.fn() }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess: mock.access }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: mock.active }));
vi.mock("@/lib/supabase-queries", () => ({
  getAuthenticatedUser: async () => {
    const query: any = { select: () => query, eq: (...a: unknown[]) => (mock.eq(...a), query), returns: mock.rows };
    return { supabase: { from: () => query, rpc: mock.rpc } };
  },
}));
import { GET, POST } from "../../../app/api/import/always-ask/route";

const revision = "00000000-0000-4000-8000-000000000001";
const choice = { expectedBudgetId: 27, merchantId: 4, revision, alwaysAsk: false };
const post = (body: unknown) =>
  POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) }));
beforeEach(() => {
  vi.resetAllMocks();
  mock.access.mockResolvedValue(null);
  mock.active.mockResolvedValue(27);
});
it("lists only the merchants that are on, by name", async () => {
  mock.rows.mockResolvedValue({
    data: [
      { merchant_id: 9, revision, global_merchants: { display_name: "Target" } },
      { merchant_id: 4, revision, global_merchants: { display_name: "Costco" } },
    ],
    error: null,
  });
  const response = await GET(new Request("http://localhost/api?budgetId=27"));
  expect((await response.json()).merchants.map((m: { name: string }) => m.name)).toEqual(["Costco", "Target"]);
  expect(mock.eq.mock.calls).toEqual([["account_id", 27], ["always_ask", true]]);
  expect((await GET(new Request("http://localhost/api?budgetId=28"))).status).toBe(409);
});
it("turns one off with a version check", async () => {
  mock.rpc.mockResolvedValue({ data: { status: "saved", preference: { revision: "next" } }, error: null });
  expect(await (await post(choice)).json()).toEqual({ revision: "next" });
  expect(mock.rpc).toHaveBeenCalledWith("save_category_preference", {
    p_budget_id: 27, p_merchant_id: 4, p_revision: revision, p_always_ask: false,
  });
  mock.rpc.mockResolvedValue({ data: { status: "conflict" }, error: null });
  expect((await post(choice)).status).toBe(409);
});
it("doesn't save for viewers, another budget, or without a version", async () => {
  expect((await post({ ...choice, revision: null })).status).toBe(400);
  expect((await post({ ...choice, expectedBudgetId: 28 })).status).toBe(409);
  mock.access.mockResolvedValue(new Response(null, { status: 403 }));
  expect((await post(choice)).status).toBe(403);
  expect(mock.rpc).not.toHaveBeenCalled();
});
