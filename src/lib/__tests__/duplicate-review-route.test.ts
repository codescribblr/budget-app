import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ access: vi.fn(), active: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess: mock.access }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: mock.active }));
vi.mock("@/lib/supabase-queries", () => ({
  getAuthenticatedUser: async () => ({ supabase: { rpc: mock.rpc } }),
}));
import { POST } from "@/app/api/transactions/duplicate-review/route";

const entries = [1, 2, 3].map((id) => ({ id, revision: crypto.randomUUID() }));
const merge = () => ({
  expectedBudgetId: 27,
  operationId: crypto.randomUUID(),
  action: "merge",
  entries,
  keep: 2,
  separate: [3],
  details: {
    description: "Harbor Cafe",
    date: "2026-11-25",
    merchantEntry: 1,
    accountEntry: 2,
    is_historical: false,
    splits: [{ category_id: 5, amount: 12.5, tag_ids: [7] }],
  },
});
const post = (body: unknown) =>
  POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) }));
beforeEach(() => {
  vi.resetAllMocks();
  mock.access.mockResolvedValue(null);
  mock.active.mockResolvedValue(27);
  mock.rpc.mockResolvedValue({ data: { status: "saved", kept: 2, removed: 1 }, error: null });
});
describe("duplicate decisions", () => {
  it("saves the whole group in one step that's safe to send again", async () => {
    const { expectedBudgetId, operationId, ...choice } = merge();
    const response = await post({ expectedBudgetId, operationId, ...choice });
    expect(await response.json()).toEqual({ saved: true, action: "merge", removed: 1 });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("resolve_duplicate_group", {
      p_budget_id: 27,
      p_operation_id: operationId,
      p_decision: choice,
    });
  });
  it("turns away half a decision, and one from a page that's been open since before this", async () => {
    const { details, keep, separate, ...rest } = merge();
    expect((await post({ ...rest, keep, separate })).status).toBe(400);
    expect((await post({ ...rest, action: "keep", details })).status).toBe(400);
    expect((await post({ ...rest, action: "keep", entries: [entries[0]] })).status).toBe(400);
    const old = await post({ expectedBudgetId: 27, operationId: rest.operationId, action: "delete", entries: entries.slice(0, 2), keepId: 1 });
    expect(old.status).toBe(400);
    expect((await old.json()).error).toContain("scan again");
    expect(mock.rpc).not.toHaveBeenCalled();
    expect((await post({ ...rest, action: "keep" })).status).toBe(200);
  });
  it("never writes for a viewer or another budget", async () => {
    mock.active.mockResolvedValue(28);
    expect((await post(merge())).status).toBe(409);
    mock.access.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await post(merge())).status).toBe(403);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("says what happened when nothing was saved", async () => {
    mock.rpc.mockResolvedValue({ data: { status: "conflict" }, error: null });
    expect((await post(merge())).status).toBe(409);
    mock.rpc.mockResolvedValue({ data: null, error: { code: "22023" } });
    expect((await post(merge())).status).toBe(400);
    mock.rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    expect((await post(merge())).status).toBe(403);
    vi.spyOn(console, "error").mockImplementation(() => {});
    mock.rpc.mockResolvedValue({ data: null, error: { code: "08006" } });
    expect((await post(merge())).status).toBe(500);
  });
});
