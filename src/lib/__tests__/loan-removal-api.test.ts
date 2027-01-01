import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const mocks = vi.hoisted(() => ({ rows: {} as Record<string, Row[]>, goalError: null as Error | null }));
vi.mock("@/lib/external-api/auth", () => ({
  authenticateApiKeyRequest: async () => ({ apiKeyId: "key", keyName: "Key", budgetAccountId: 27, createdBy: "me", permissions: ["loans:read", "loans:write"] }),
  logApiKeyUsage: async () => {},
}));
vi.mock("@/lib/external-api/rate-limiter", async (original) => ({ ...(await original<object>()), checkExternalApiRateLimit: async () => {} }));
vi.mock("@/lib/external-api/scopes", async (original) => ({ ...(await original<object>()), requireScope: () => "loans:write" }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      let found = mocks.rows[table];
      let removing = false;
      const answer = () => {
        if (table === "goals" && mocks.goalError) return { data: null, error: mocks.goalError };
        if (removing) {
          mocks.rows[table] = mocks.rows[table].filter((row) => !found.includes(row));
          // What the database does: goals.linked_loan_id is ON DELETE CASCADE.
          if (table === "loans") mocks.rows.goals = mocks.rows.goals.filter((goal) => !found.some((loan) => loan.id === goal.linked_loan_id));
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
import { DELETE } from "@/app/api/v1/loans/[id]/route";
import { generateOpenApiSpec } from "@/lib/external-api/openapi/generate-spec";

const remove = async (id: number) => {
  const response = await DELETE(new NextRequest(`http://localhost/api/v1/loans/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id: String(id) }) });
  return { status: response.status, body: await response.json() };
};
const ids = (table: string) => mocks.rows[table].map(({ id }) => id);

beforeEach(() => {
  mocks.goalError = null;
  mocks.rows = {
    loans: [{ id: 4, account_id: 27 }, { id: 5, account_id: 27 }, { id: 6, account_id: 99 }],
    goals: [{ id: 9, account_id: 27, linked_loan_id: 4 }, { id: 10, account_id: 99, linked_loan_id: 6 }],
  };
});

describe("removing a loan through the public API", () => {
  it("refuses while a goal follows it, and keeps both", async () => {
    expect(await remove(4)).toEqual({
      status: 400,
      body: { error: { code: "validation_error", message: "A goal still follows this loan. Set its balance to 0 to keep both, or remove the goal first." } },
    });
    expect(ids("loans")).toEqual([4, 5, 6]);
    expect(ids("goals")).toEqual([9, 10]);
  });
  it("removes a loan no goal follows", async () => {
    expect(await remove(5)).toMatchObject({ status: 200, body: { data: { success: true } } });
    expect(ids("loans")).toEqual([4, 6]);
    expect(ids("goals")).toEqual([9, 10]);
  });
  it("removes the loan once its goal is gone", async () => {
    mocks.rows.goals = [];
    expect((await remove(4)).status).toBe(200);
    expect(ids("loans")).toEqual([5, 6]);
  });
  it("removes nothing when it can't tell whether a goal follows it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.goalError = new Error("offline");
    expect(await remove(5)).toMatchObject({ status: 500, body: { error: { code: "internal_error" } } });
    expect(ids("loans")).toEqual([4, 5, 6]);
    log.mockRestore();
  });
  it("says nothing about a loan in another budget, or its goal", async () => {
    expect(await remove(6)).toMatchObject({ status: 404, body: { error: { code: "not_found" } } });
    expect(ids("loans")).toEqual([4, 5, 6]);
  });
  it("is explained in the API reference", () => {
    const { paths } = generateOpenApiSpec("http://localhost") as unknown as { paths: Record<string, Record<string, { description: string; responses: object }>> };
    const operation = paths["/api/v1/loans/{id}"].delete;
    expect(operation.description).toContain("when a goal follows the loan");
    expect(operation.responses).toHaveProperty("400");
  });
});
