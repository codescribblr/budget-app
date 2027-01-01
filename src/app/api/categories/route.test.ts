import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const { createCategory, checkWriteAccess } = vi.hoisted(() => ({
  createCategory: vi.fn(),
  checkWriteAccess: vi.fn(),
}));
vi.mock("@/lib/supabase-queries", () => ({ createCategory }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: async () => 7 }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess }));

const body = { name: "Car insurance", monthly_amount: 75 };
function create(expectedBudgetId?: unknown) {
  return POST(
    new NextRequest("https://example.test/api/categories", {
      method: "POST",
      body: JSON.stringify({ ...body, expectedBudgetId }),
    }),
  );
}

describe("budget-scoped envelope creation", () => {
  beforeEach(() => {
    createCategory.mockReset().mockResolvedValue({ ...body, id: 9 });
    checkWriteAccess.mockReset().mockResolvedValue(null);
  });
  it.each([2, "7", null])(
    "refuses a different or malformed expected budget, %s",
    async (id) => {
      const response = await create(id);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "BUDGET_CHANGED" });
      expect(createCategory).not.toHaveBeenCalled();
    },
  );
  it.each([7, undefined])(
    "strips guard metadata and keeps classic clients working, %s",
    async (id) => {
      const response = await create(id);
      expect(response.status).toBe(201);
      expect(createCategory).toHaveBeenCalledWith(body);
    },
  );
  it("requires write access first", async () => {
    checkWriteAccess.mockResolvedValueOnce(
      new Response("Forbidden", { status: 403 }),
    );
    expect((await create(7)).status).toBe(403);
    expect(createCategory).not.toHaveBeenCalled();
  });
});
