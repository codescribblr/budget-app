import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "@/app/api/categories/[id]/route";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: async () => 42 }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess: async () => null }));
vi.mock("@/lib/supabase-queries", () => ({
  getAuthenticatedUser: async () => ({ supabase: { rpc } }),
}));
vi.mock("@/lib/guarded-record-route", () => ({ guardedRecordUpdate: vi.fn() }));

const revision = "732b8d35-9a6d-4a5f-88e6-ade3589e5a60";
const operationId = "90df375e-4920-4412-ae56-5c3929ea86d2";
const patch = (expectedAvailable?: unknown) =>
  PATCH(
    new NextRequest("http://localhost/api/categories/12", {
      method: "PATCH",
      body: JSON.stringify({
        current_balance: 0,
        expectedRevision: revision,
        expectedBudgetId: 42,
        operationId,
        expectedAvailable,
      }),
    }),
    { params: Promise.resolve({ id: "12" }) },
  );

beforeEach(() => rpc.mockReset());
describe("guarded envelope balance changes", () => {
  it("checks the reviewed negative savings and envelope revision together", async () => {
    rpc.mockResolvedValue({ data: { status: "saved", result: { current_balance: 0 } } });
    expect((await patch(-0.1 - 0.2)).status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("run_envelope_command", {
      p_budget_id: 42,
      p_operation_id: operationId,
      p_command: {
        kind: "set-balance",
        amount: 0,
        categoryId: 12,
        expectedRevisions: { 12: revision },
        expectedAvailable: -0.3,
      },
    });
  });
  it("surfaces a stale savings total as a conflict without a second write", async () => {
    rpc.mockResolvedValue({ data: { status: "conflict", error: "Available to save changed." } });
    const result = await patch(0);
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ code: "STALE_RECORD" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("rejects invalid reviewed amounts before running a command", async () => {
    expect((await patch("10.01")).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("keeps accepting revision-guarded balance changes from older clients", async () => {
    rpc.mockResolvedValue({ data: { status: "saved", result: { current_balance: 0 } } });
    expect((await patch()).status).toBe(200);
    expect(rpc.mock.calls[0][1].p_command).not.toHaveProperty("expectedAvailable");
  });
});
