import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), write: vi.fn(), category: vi.fn() }));
vi.mock("@/lib/supabase-queries", () => ({
  getAuthenticatedUser: async () => ({ supabase: { rpc: mocks.rpc }, user: {} }),
  getCategoryById: mocks.category,
  updateCategory: vi.fn(),
}));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: async () => 27 }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess: mocks.write }));
vi.mock("@/lib/audit/account-balance-audit", () => ({ createNetWorthSnapshot: vi.fn() }));
vi.mock("@/lib/envelope-command-route", () => ({ executeEnvelopeCommand: vi.fn() }));
import { NextRequest } from "next/server";
import { DELETE } from "@/app/api/categories/[id]/route";
import { deleteCategories, explainRefused } from "@/lib/delete-categories";

const revision = "00000000-0000-0000-0000-000000000001";
const inUse = "Move its money first, then archive this envelope to preserve its history.";
const remove = async (body?: unknown) => {
  const response = await DELETE(
    new NextRequest("http://localhost/api/categories/4", { method: "DELETE", body: body ? JSON.stringify(body) : undefined }),
    { params: Promise.resolve({ id: "4" }) },
  );
  return { status: response.status, body: await response.json().catch(() => null) };
};
const guarded = { p_budget_id: 27, p_table: "categories", p_id: 4, p_revision: revision, p_patch: {}, p_delete: true };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.write.mockResolvedValue(null);
  mocks.category.mockResolvedValue({ id: 4, revision });
  mocks.rpc.mockResolvedValue({ data: { status: "saved", record: { success: true } }, error: null });
});

describe("removing a category in classic", () => {
  it("goes through the same rule as the new interface", async () => {
    expect(await remove()).toEqual({ status: 200, body: { success: true } });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("save_guarded_record", guarded);
  });
  it("says why one in use was kept", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: inUse } });
    expect(await remove()).toEqual({ status: 400, body: { error: inUse } });
  });
  it("says when it's already gone", async () => {
    mocks.category.mockResolvedValue(null);
    expect(await remove()).toEqual({ status: 404, body: { error: "Category not found" } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("still holds the new interface to the revision it saw", async () => {
    await remove({ expectedRevision: revision, expectedBudgetId: 27 });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("save_guarded_record", guarded);
    expect(mocks.category).not.toHaveBeenCalled();
  });
  it("refuses people who can only view", async () => {
    mocks.write.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await remove()).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("removing several categories at once", () => {
  const some = [{ id: 1, name: "Groceries" }, { id: 2, name: "Old trip" }, { id: 3, name: "Gas" }, { id: 4, name: "Gifts" }];
  it("carries on past a refusal, and tells what happened to each", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/4")) throw new TypeError("offline");
      return url.endsWith("/2") ? Response.json({ success: true }) : Response.json({ error: inUse }, { status: 400 });
    }));
    const { deleted, refused } = await deleteCategories(some);
    vi.unstubAllGlobals();
    expect([...deleted]).toEqual([2]);
    expect(refused.map(({ id }) => id)).toEqual([1, 3, 4]);
    expect(explainRefused(refused)).toBe(`Groceries, Gas: ${inUse} Gifts: We couldn't reach the server. Check your connection and try again.`);
  });
});
