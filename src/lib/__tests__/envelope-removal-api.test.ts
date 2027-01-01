import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const mocks = vi.hoisted(() => ({ rows: {} as Record<string, Row[]>, splitError: null as Error | null }));
vi.mock("@/lib/external-api/auth", () => ({
  authenticateApiKeyRequest: async () => ({ apiKeyId: "key", keyName: "Key", budgetAccountId: 27, createdBy: "me", permissions: ["categories:read", "categories:write"] }),
  logApiKeyUsage: async () => {},
}));
vi.mock("@/lib/external-api/rate-limiter", async (original) => ({ ...(await original<object>()), checkExternalApiRateLimit: async () => {} }));
vi.mock("@/lib/external-api/scopes", async (original) => ({ ...(await original<object>()), requireScope: () => "categories:write" }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      let found = mocks.rows[table];
      let removing = false;
      const answer = () => {
        if (table === "transaction_splits" && mocks.splitError) return { data: null, error: mocks.splitError };
        if (removing) {
          mocks.rows[table] = mocks.rows[table].filter((row) => !found.includes(row));
          // What the database does: transaction_splits.category_id is ON DELETE CASCADE.
          if (table === "categories") mocks.rows.transaction_splits = mocks.rows.transaction_splits.filter((split) => !found.some((envelope) => envelope.id === split.category_id));
        }
        return { data: found, error: null };
      };
      const query = {
        select: () => query,
        limit: () => query,
        delete: () => { removing = true; return query; },
        eq: (column: string, value: unknown) => { found = found.filter((row) => row[column] === value); return query; },
        maybeSingle: async () => ({ data: found[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
      };
      return query;
    },
  }),
}));
import { DELETE } from "@/app/api/v1/categories/[id]/route";
import { generateOpenApiSpec } from "@/lib/external-api/openapi/generate-spec";

const remove = async (id: number) => {
  const response = await DELETE(new NextRequest(`http://localhost/api/v1/categories/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id: String(id) }) });
  return { status: response.status, body: await response.json() };
};
const refused = (message: string) => ({ status: 400, body: { error: { code: "validation_error", message } } });
const inUse = refused("This envelope has money or transactions. Move its money first, then archive it to preserve its history.");
const managed = refused("Use the linked goal or buffer to manage this envelope.");
const envelope = (id: number, over: Row = {}): Row => ({ id, account_id: 27, current_balance: 0, is_system: false, is_goal: false, ...over });
let before: string;
const stored = () => JSON.stringify(mocks.rows);

beforeEach(() => {
  mocks.splitError = null;
  mocks.rows = {
    categories: [
      envelope(1), envelope(2, { current_balance: 12.5 }), envelope(3, { current_balance: -4 }), envelope(4),
      envelope(5, { is_system: true }), envelope(6, { is_goal: true }), envelope(7, { account_id: 99, current_balance: 8 }),
    ],
    transaction_splits: [{ id: 50, category_id: 4 }, { id: 51, category_id: 7 }],
  };
  before = stored();
});

describe("removing an envelope through the public API", () => {
  it.each([["money", 2], ["a shortfall", 3], ["transactions", 4]])("refuses one with %s, and changes nothing", async (_, id) => {
    expect(await remove(id)).toEqual(inUse);
    expect(stored()).toBe(before);
  });
  it.each([["the income buffer", 5], ["a goal", 6]])("refuses one that belongs to %s", async (_, id) => {
    expect(await remove(id)).toEqual(managed);
    expect(stored()).toBe(before);
  });
  it("removes an unused one, and nothing else", async () => {
    expect(await remove(1)).toMatchObject({ status: 200, body: { data: { success: true } } });
    expect(mocks.rows.categories.map(({ id }) => id)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(mocks.rows.transaction_splits).toHaveLength(2);
  });
  it("reads a zero the database sends as text", async () => {
    mocks.rows.categories = [envelope(1, { current_balance: "0.00" })];
    expect((await remove(1)).status).toBe(200);
  });
  it("removes nothing when it can't tell whether it has transactions", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.splitError = new Error("offline");
    expect(await remove(1)).toMatchObject({ status: 500, body: { error: { code: "internal_error" } } });
    expect(stored()).toBe(before);
    log.mockRestore();
  });
  it("says nothing about one in another budget", async () => {
    expect(await remove(7)).toMatchObject({ status: 404, body: { error: { code: "not_found" } } });
    expect(stored()).toBe(before);
  });
  it("is explained in the API reference", () => {
    const { paths } = generateOpenApiSpec("http://localhost") as unknown as { paths: Record<string, Record<string, { description: string; responses: object }>> };
    const operation = paths["/api/v1/categories/{id}"].delete;
    expect(operation.description).toContain("when the envelope has money or transactions");
    expect(operation.responses).toHaveProperty("400");
  });
});
