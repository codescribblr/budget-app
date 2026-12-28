import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalApiContext } from "../external-api/types";

// The database moves the money (scripts/test-release-database.py checks how). What is
// left to prove here is that the API asks it for the same change as the app does.
const context: ExternalApiContext = { apiKeyId: "key", keyName: "Key", budgetAccountId: 7, createdBy: "maker", permissions: ["transactions:write"] };
const REVISION = "11111111-1111-4111-8111-111111111111";
type Split = { category_id: number; amount: number };
const db = vi.hoisted(() => ({ rpc: vi.fn(), row: null as object | null }));

vi.mock("@/lib/supabase/server", () => {
  const query = () => {
    const answer = async () => ({ data: db.row, error: null });
    const chain: Record<string, unknown> = { maybeSingle: answer, single: answer };
    for (const step of ["select", "eq"]) chain[step] = () => chain;
    chain.in = async (_column: string, ids: number[]) => ({ data: ids.map((id) => ({ id })), error: null });
    return chain;
  };
  // Every API request that writes is recorded around what it changes. budget-isolation.test.ts checks that.
  const rpc = async (name: string, args: object) => (name.endsWith("_agent_action") ? { data: null, error: null } : db.rpc(name, args));
  const client = { rpc, from: query, auth: { getUser: async () => ({ data: { user: { id: "maker" } }, error: null }) } };
  return { createServiceRoleClient: () => client, createClient: async () => client };
});
vi.mock("@/lib/external-api/auth", () => ({ authenticateApiKeyRequest: async () => context, logApiKeyUsage: async () => {} }));
vi.mock("@/lib/external-api/rate-limiter", async (original) => ({ ...(await original<object>()), checkExternalApiRateLimit: async () => {} }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: async () => 7 }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess: async () => null }));
vi.mock("@/lib/db/merchant-groups", () => ({ getOrCreateMerchantGroup: async () => ({ group: null }) }));
vi.mock("@/lib/budget/budget-alert-check", () => ({ scheduleCategoryOverBudgetCheck: () => {} }));

import * as appList from "@/app/api/transactions/route";
import * as appOne from "@/app/api/transactions/[id]/route";
import * as apiList from "@/app/api/v1/transactions/route";
import * as apiOne from "@/app/api/v1/transactions/[id]/route";

const holds = (...transaction_splits: Split[]) => {
  db.row = { id: 1, revision: REVISION, total_amount: transaction_splits.reduce((sum, split) => sum + split.amount, 0) || 30, transaction_splits };
};
const request = (method: string, body?: object) => new NextRequest("http://localhost/transactions/1", { method, body: body && JSON.stringify(body) });
const params = { params: Promise.resolve({ id: "1" }) };
async function api(method: "POST" | "PATCH" | "DELETE", body?: object) {
  const response = await (method === "POST" ? apiList.POST(request(method, body)) : apiOne[method](request(method, body), params));
  return { status: response.status, body: await response.json() };
}
/** The change each one asked the database for. */
async function asked(command: string, send: () => Promise<unknown>) {
  db.rpc.mockClear();
  await send();
  expect(db.rpc.mock.calls.map(([name]) => name)).toEqual([command]);
  const { p_id, p_revision, p_patch: { merchant_group_id: _group, ...patch }, p_delete } = db.rpc.mock.calls[0][1];
  return { p_id, p_revision, patch, p_delete };
}
const viaApi = (method: "POST" | "PATCH" | "DELETE", body?: object) => asked("save_transaction_for_key", () => api(method, body));
const viaApp = (method: "POST" | "PATCH" | "DELETE", body: object = {}) => {
  const guarded = { expectedBudgetId: 7, ...(method === "POST" ? { operationId: REVISION } : { expectedRevision: REVISION }), ...body };
  return asked("save_transaction_command", () => (method === "POST" ? appList.POST(request(method, guarded)) : appOne[method](request(method, guarded), params)));
};

beforeEach(() => {
  holds({ category_id: 3, amount: 30 });
  db.rpc.mockReset().mockResolvedValue({ data: { status: "saved", record: { id: 1, splits: [] } }, error: null });
});

describe("a transaction changed with an API key", () => {
  const made = { description: "Shop", date: "2026-12-01", account_id: 5, credit_card_id: null, transaction_type: "expense", is_historical: false, splits: [{ category_id: 3, amount: 30 }] };
  it.each([
    ["an expense", {}],
    ["income", { transaction_type: "income" }],
    ["a past one", { is_historical: true }],
    ["two envelopes", { splits: [{ category_id: 3, amount: 30 }, { category_id: 4, amount: 12.5 }] }],
  ])("is created like one made in the app: %s", async (_name, more) => {
    expect(await viaApi("POST", { ...made, ...more })).toEqual(await viaApp("POST", { ...made, ...more }));
  });

  it("is deleted like one deleted in the app", async () => {
    expect(await viaApi("DELETE")).toEqual(await viaApp("DELETE"));
  });

  const alone = (category_id: number, amount: number) => ({ splits: [{ category_id, amount }] });
  it.each([
    ["total_amount", { total_amount: 50 }, alone(3, 50)],
    ["amount", { amount: 50 }, alone(3, 50)],
    ["category_id", { category_id: 4 }, alone(4, 30)],
    ["amount and category_id", { amount: 50, category_id: 4 }, alone(4, 50)],
    ["splits", { splits: [{ category_id: 3, amount: 10 }, { category_id: 4, amount: 20 }] }, { splits: [{ category_id: 3, amount: 10 }, { category_id: 4, amount: 20 }] }],
    ["type", { transaction_type: "income" }, { transaction_type: "income" }],
    ["account", { account_id: null, credit_card_id: 6 }, { account_id: null, credit_card_id: 6 }],
    ["is_historical", { is_historical: true }, { is_historical: true }],
  ])("is changed like one changed in the app: %s", async (_name, sent, inApp) => {
    expect(await viaApi("PATCH", sent)).toEqual(await viaApp("PATCH", inApp));
  });

  it("changes nothing it wasn't asked to when the whole transaction is sent back", async () => {
    holds({ category_id: 3, amount: 30 }, { category_id: 4, amount: 12.5 });
    const whole = { id: 1, budget_account_id: 7, user_id: "maker", created_at: "x", updated_at: "x", revision: "x", transaction_splits: [], total_amount: 42.5, date: "2026-12-02" };
    expect((await viaApi("PATCH", whole)).patch).toEqual({ date: "2026-12-02" });
  });

  it("keeps its total when it leaves its envelope or never had one", async () => {
    expect((await viaApi("PATCH", { category_id: null })).patch).toEqual({ splits: [], total_amount: 30 });
    holds();
    expect((await viaApi("PATCH", { amount: 45 })).patch).toEqual({ total_amount: 45 });
  });

  it.each([
    ["a new amount for a split one", { amount: 50 }, /Send splits/],
    ["one envelope for a split one", { category_id: 3 }, /Send splits/],
    ["a column that isn't there", { notes: "Hi" }, /no notes/],
    ["splits that aren't a list", { splits: { category_id: 3 } }, /list/],
  ])("is refused without a change: %s", async (_name, body, message) => {
    holds({ category_id: 3, amount: 30 }, { category_id: 4, amount: 12.5 });
    const answer = await api("PATCH", body);
    expect([answer.status, answer.body.error.code]).toEqual([400, "validation_error"]);
    expect(answer.body.error.message).toMatch(message);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("looks again when someone else saved it first", async () => {
    db.rpc.mockImplementationOnce(async () => {
      holds({ category_id: 4, amount: 30 });
      return { data: { status: "conflict" }, error: null };
    });
    expect((await api("PATCH", { amount: 50 })).status).toBe(200);
    expect(db.rpc.mock.calls.map(([, { p_patch }]) => p_patch)).toEqual([alone(3, 50), alone(4, 50)]);
    db.rpc.mockResolvedValue({ data: { status: "conflict" }, error: null });
    expect((await api("DELETE")).status).toBe(400);
  });

  it("answers plainly when it's gone, refused or not allowed", async () => {
    db.rpc.mockResolvedValue({ data: { status: "missing" }, error: null });
    expect((await api("PATCH", { date: "2026-12-02" })).status).toBe(404);
    expect(await api("DELETE")).toMatchObject({ status: 200, body: { data: { success: true } } });
    db.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "Choose one account or card." } });
    expect(await api("PATCH", { credit_card_id: 6 })).toMatchObject({ status: 400, body: { error: { message: "Choose one account or card." } } });
    db.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "You no longer have edit access to this budget." } });
    expect((await api("DELETE")).status).toBe(401);
  });
});
