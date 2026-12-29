import { beforeEach, expect, it, vi } from "vitest";
import { handleNetWorthSnapshot } from "../scheduled-jobs/job-handlers";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({ rpc: mocks.rpc, from: () => ({ select: () => ({ is: async () => ({ data: [{ id: 1 }, { id: 2 }, { id: 3 }], error: null }) }) }) }),
}));
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

it("saves each budget by itself, so one that can't be saved doesn't stop the others", async () => {
  mocks.rpc.mockResolvedValue({ error: null });
  expect(await handleNetWorthSnapshot()).toMatchObject({ success: true });
  mocks.rpc.mockClear();
  mocks.rpc.mockImplementation(async (_name, { p_budgets: [budget] }) => ({ error: budget === 2 ? { message: "no" } : null }));
  expect(await handleNetWorthSnapshot()).toEqual({ success: false, message: "Created net worth snapshots for 2 accounts, 1 errors" });
  expect(mocks.rpc.mock.calls).toEqual([1, 2, 3].map((budget) => ["save_net_worth_today", { p_budgets: [budget] }]));
});
