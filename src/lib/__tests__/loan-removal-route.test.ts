import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  remove: vi.fn(),
  write: vi.fn(),
}));
vi.mock("@/lib/supabase-queries", () => ({
  getAuthenticatedUser: mocks.auth,
  deleteLoan: mocks.remove,
  getLoanById: vi.fn(),
  updateLoan: vi.fn(),
}));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: async () => 27 }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess: mocks.write }));
vi.mock("@/lib/subscription-utils", () => ({
  requirePremiumSubscription: vi.fn(),
  PremiumRequiredError: class extends Error {},
}));
vi.mock("@/lib/audit/account-balance-audit", () => ({
  createNetWorthSnapshot: vi.fn(),
}));
import { DELETE } from "@/app/api/loans/[id]/route";

const revision = "00000000-0000-0000-0000-000000000001";
const message =
  "A goal still follows this loan. Mark the loan as paid off to keep both, or remove the goal first.";
let goals: { data: unknown; error: unknown };
const rpc = vi.fn();
const remove = (body?: unknown) =>
  DELETE(
    new Request("http://localhost/api/loans/4", {
      method: "DELETE",
      body: body ? JSON.stringify(body) : undefined,
    }),
    { params: Promise.resolve({ id: "4" }) },
  );
beforeEach(() => {
  vi.clearAllMocks();
  goals = { data: [], error: null };
  const query = {
    select: () => query,
    eq: () => query,
    limit: async () => goals,
  };
  mocks.auth.mockResolvedValue({ supabase: { from: () => query, rpc }, user: {} });
  mocks.write.mockResolvedValue(null);
});
describe("removing a loan", () => {
  it("tells the new interface which goal rule stopped it", async () => {
    rpc.mockResolvedValue({ error: { code: "22023", message } });
    const response = await remove({ expectedRevision: revision, expectedBudgetId: 27 });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: message });
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("keeps a loan and its goal when classic asks to delete it", async () => {
    goals = { data: [{ id: 9 }], error: null };
    const response = await remove();
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("A goal still follows this loan");
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("does not delete when it can't tell whether a goal is linked", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    goals = { data: null, error: new Error("offline") };
    expect((await remove()).status).toBe(500);
    expect(mocks.remove).not.toHaveBeenCalled();
    log.mockRestore();
  });
  it("still deletes an unlinked loan for classic", async () => {
    expect((await remove()).status).toBe(200);
    expect(mocks.remove).toHaveBeenCalledWith(4);
  });
  it("refuses people who can only view", async () => {
    mocks.write.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await remove()).status).toBe(403);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
