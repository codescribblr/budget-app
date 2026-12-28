import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The classic screens don't say which version they saw. The database moves the money
// (scripts/test-release-database.py checks how), so this checks what it's asked to do.
const REVISION = "11111111-1111-4111-8111-111111111111";
type Row = { revision: string; total_amount: number; transaction_type: string; transaction_splits: { category_id: number; amount: number }[] };
const db = vi.hoisted(() => ({ rpc: vi.fn(), current: null as object | null, listed: [] as object[], updates: [] as unknown[], alerts: [] as number[][] }));

vi.mock("@/lib/supabase/server", () => {
  const query = () => {
    let update: Record<string, unknown> | null = null;
    const chain: Record<string, unknown> = {
      maybeSingle: async () => ({ data: db.current, error: null }),
      single: async () => ({ data: { id: 1, splits: [], tags: [] }, error: null }),
      then: (done: (answer: object) => void) => { if (update) db.updates.push(update); done({ data: db.listed, error: null }); },
      update: (values: Record<string, unknown>) => { update = { ...values }; return chain; },
      eq: (column: string, value: unknown) => { if (update) update[`where ${column}`] = value; return chain; },
    };
    for (const step of ["select", "in", "order"]) chain[step] = () => chain;
    return chain;
  };
  return { createClient: async () => ({ rpc: db.rpc, from: query, auth: { getUser: async () => ({ data: { user: { id: "person" } }, error: null }) } }) };
});
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: async () => 7 }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess: async () => null }));
vi.mock("@/lib/db/merchant-groups", () => ({ getOrCreateMerchantGroup: async () => ({ group: { id: 9 } }) }));
vi.mock("@/lib/budget/budget-alert-check", () => ({ scheduleCategoryOverBudgetCheck: (_budget: number, ids: number[]) => db.alerts.push(ids) }));

import * as bulk from "@/app/api/transactions/bulk-update/route";
import * as duplicates from "@/app/api/transactions/delete-duplicates/route";
import * as merge from "@/app/api/transactions/merge-duplicates/route";
import * as one from "@/app/api/transactions/[id]/route";
import * as list from "@/app/api/transactions/route";

const holds = (...transaction_splits: Row["transaction_splits"]) => {
  db.current = { revision: REVISION, total_amount: 30, transaction_type: "expense", transaction_splits } satisfies Row;
};
const request = (method: string, body?: object) => new NextRequest("http://localhost/x", { method, body: body && JSON.stringify(body) });
const params = { params: Promise.resolve({ id: "1" }) };
const edit = (body: object) => one.PATCH(request("PATCH", body), params);
const asked = () => db.rpc.mock.calls.map(([name, args]) => [name, JSON.parse(JSON.stringify(args))]);
const command = (change: object) => ["save_transaction_command", { p_budget_id: 7, p_id: 1, p_revision: REVISION, p_patch: {}, p_delete: false, p_operation_id: null, ...change }];

beforeEach(() => {
  Object.assign(db, { listed: [], updates: [], alerts: [] });
  holds({ category_id: 3, amount: 30 });
  vi.spyOn(console, "error").mockImplementation(() => {});
  db.rpc.mockReset().mockImplementation(async (_name, { p_patch }) => ({ data: { status: "saved", record: { id: 1, is_historical: false, transaction_type: "expense", splits: p_patch?.splits ?? [{ category_id: 3, amount: 30 }] } }, error: null }));
});

describe("a transaction changed on a classic screen", () => {
  it("is added in one step", async () => {
    expect((await list.POST(request("POST", { date: "2026-12-01", description: "Shop", splits: [{ category_id: 3, amount: 10.126 }] }))).status).toBe(201);
    expect(asked()).toEqual([command({ p_id: null, p_revision: null, p_operation_id: expect.any(String), p_patch: {
      date: "2026-12-01", description: "Shop", transaction_type: "expense", is_historical: false, merchant_group_id: 9, account_id: null, credit_card_id: null, tag_ids: [], splits: [{ category_id: 3, amount: 10.13 }],
    } })]);
    expect(db.alerts).toEqual([[3]]);
  });

  it("sends only what changed, and checks only envelopes whose money moved", async () => {
    await edit({ description: "Renamed", splits: [{ category_id: 3, amount: 30 }], notes: "not a column" });
    await edit({ splits: [{ category_id: 4, amount: 30 }] });
    expect(asked()).toEqual([command({ p_patch: { description: "Renamed" } }), command({ p_patch: { splits: [{ category_id: 4, amount: 30 }] } })]);
    expect(db.alerts).toEqual([[3, 4]]);
  });

  it("starts again from the newest version when someone else saves first", async () => {
    db.rpc.mockImplementationOnce(async () => {
      Object.assign(db.current!, { revision: "newer", total_amount: 45 });
      return { data: { status: "conflict" }, error: null };
    });
    const answer = await bulk.POST(request("POST", { transactionIds: [1], updates: { categoryId: 4 } }));
    expect(await answer.json()).toMatchObject({ success: true, updated: 1 });
    expect(asked().map(([, { p_revision, p_patch }]) => [p_revision, p_patch.splits[0].amount])).toEqual([[REVISION, 30], ["newer", 45]]);
    db.rpc.mockReset().mockResolvedValue({ data: { status: "conflict" }, error: null });
    expect((await edit({ date: "2026-12-02" })).status).toBe(409);
    expect(db.rpc).toHaveBeenCalledTimes(3);
  });

  it("says why it was refused, and tells gone from not allowed", async () => {
    db.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "Choose one account or card." } });
    const refused = await edit({ account_id: 1, credit_card_id: 2 });
    expect([refused.status, await refused.json()]).toEqual([400, { error: "Choose one account or card." }]);
    db.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "No." } });
    expect((await one.DELETE(request("DELETE"), params)).status).toBe(403);
    db.rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "Too slow." } });
    expect((await one.DELETE(request("DELETE"), params)).status).toBe(500);
    db.current = null;
    expect((await edit({ date: "2026-12-02" })).status).toBe(404);
  });

  it("is only labeled as past by a bulk edit, inside this budget", async () => {
    await bulk.POST(request("POST", { transactionIds: [1], updates: { isHistorical: true } }));
    expect(db.updates).toEqual([{ is_historical: true, "where id": 1, "where budget_account_id": 7 }]);
    expect(asked()).toEqual([command({})]);
  });
});

describe("duplicates", () => {
  const kept = { date: "2026-12-01", description: "Shop", merchant_group_id: "", is_historical: false, transaction_type: "expense", splits: [{ category_id: 3, amount: 30, id: 8 }] };

  it("are merged in one step", async () => {
    const answer = await merge.POST(request("POST", { baseTransactionId: 1, transactionsToMerge: [2, 3], mergeData: kept }));
    expect(await answer.json()).toMatchObject({ success: true, transaction: { id: 1 } });
    expect(asked()).toEqual([["merge_transactions", { p_budget: 7, p_keep: 1, p_others: [2, 3], p_patch: { ...kept, merchant_group_id: null, splits: [{ category_id: 3, amount: 30 }] } }]]);
  });

  it.each([["22023", 400], ["42501", 403], ["40001", 500]])("that can't be merged (%s) answer %i", async (code, status) => {
    db.rpc.mockResolvedValue({ data: null, error: { code, message: "Why not." } });
    expect((await merge.POST(request("POST", { baseTransactionId: 1, transactionsToMerge: [2], mergeData: kept }))).status).toBe(status);
  });

  it("are deleted one at a time, and the count leaves out any that couldn't be", async () => {
    db.listed = [{ id: 1 }, { id: 2 }, { id: 3 }];
    db.rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "Too slow." } });
    const answer = await duplicates.POST(request("POST", { transactionIds: [1, 2, 3] }));
    expect(await answer.json()).toEqual({ success: true, deleted: 2 });
    expect(asked()).toEqual([1, 2, 3].map((p_id) => command({ p_id, p_delete: true })));
  });
});
