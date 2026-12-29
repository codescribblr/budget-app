import { afterEach, beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  items: [] as Record<string, unknown>[],
  pilots: [] as Record<string, unknown>[],
  budgets: [] as Record<string, unknown>[],
  premium: false,
}));
vi.mock("@/lib/subscription-utils", () => ({
  getUserSubscription: async () => null,
  isPremiumUser: () => db.premium,
}));
/** Just enough of a database: filters, one update, and the function that moves a connection along. */
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    rpc: async (_name: string, input: { p_id: string; p_lifecycle: string }) => {
      Object.assign(db.items.find((row) => row.id === input.p_id)!, { lifecycle: input.p_lifecycle });
      return { data: true };
    },
    from: (table: string) => {
      let rows = { plaid_items: db.items, plaid_pilots: db.pilots, budget_accounts: db.budgets }[table]!;
      let change: object | null = null;
      const query = {
        select: () => query,
        order: () => query,
        update: (values: object) => ((change = values), query),
        upsert: async (row: { account_id: number }) => {
          if (!rows.some(({ account_id }) => account_id === row.account_id)) rows.push(row as never);
          return { data: null };
        },
        is: (column: string, value: unknown) => ((rows = rows.filter((row) => (row[column] ?? null) === value)), query),
        eq: (column: string, value: unknown) => ((rows = rows.filter((row) => row[column] === value)), query),
        in: (column: string, values: unknown[]) => ((rows = rows.filter((row) => values.includes(row[column]))), query),
        lte: (column: string, value: string) => ((rows = rows.filter((row) => String(row[column]) <= value)), query),
        limit: (count: number) => ((rows = rows.slice(0, count)), query),
        maybeSingle: async () => ({ data: rows[0] ?? null }),
        single: async () => ({ data: rows[0] ?? null }),
        then: (done: (result: unknown) => void) => {
          if (change) for (const row of rows) Object.assign(row, change);
          done({ data: rows });
        },
      };
      return query;
    },
  }),
}));
import { finishDisconnects, pilot, sealedAccess } from "../service";
import { seal, unseal } from "../provider";

const bank = vi.fn();
const state = (id: string) => db.items.find((row) => row.id === id)!.lifecycle;
beforeEach(() => {
  db.premium = false;
  vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
  vi.stubGlobal("fetch", bank);
  bank.mockReset().mockImplementation(async () => Response.json({ request_id: "ok" }));
  db.budgets = [{ id: 1, owner_id: "owner", deleted_at: "2026-12-01" }, { id: 2, owner_id: "owner", deleted_at: null }];
  db.pilots = db.budgets.map(({ id }) => ({ account_id: id, owner_id: "owner", credentials: seal(`plaid-client:${id}:owner`, { client: "c", secret: "s" }) }));
  const item = (id: string, budget: number, lifecycle: string) =>
    ({ id, account_id: budget, item_id: id, lifecycle, revision: "r", mappings: [], next_check: "2026-01-01T00:00:00Z", access_secret: sealedAccess(budget, id, "token-" + id) });
  db.items = [item("deleted", 1, "disconnecting"), item("kept", 2, "active")];
});
afterEach(() => (vi.unstubAllEnvs(), vi.unstubAllGlobals()));

it("ends a deleted budget's connection with the bank provider, though the budget can't use it any more", async () => {
  expect(await pilot(1)).toBeNull();
  await finishDisconnects();
  expect(bank).toHaveBeenCalledTimes(1);
  expect(bank.mock.calls[0][0]).toContain("/item/remove");
  expect(bank.mock.calls[0][1].body).toContain("token-deleted");
  expect([state("deleted"), state("kept")]).toEqual(["disconnected", "active"]);
});

it("tries again later when the bank provider can't do it now", async () => {
  bank.mockRejectedValueOnce(new Error("offline"));
  await finishDisconnects([1]);
  expect(state("deleted")).toBe("disconnecting");
  await finishDisconnects();
  expect(bank).toHaveBeenCalledTimes(1);
  db.items[0].next_check = "2026-01-01T00:00:00Z";
  await finishDisconnects();
  expect(state("deleted")).toBe("disconnected");
});

it("lets a new budget connect banks as soon as another of the owner's budgets can", async () => {
  db.premium = true;
  db.budgets.push({ id: 3, owner_id: "owner", deleted_at: null }, { id: 4, owner_id: "someone else", deleted_at: null });
  expect(await pilot(3)).toMatchObject({ budget: 3, owner: "owner" });
  // It has its own copy, sealed for this budget only.
  const copy = db.pilots.find((row) => row.account_id === 3)!;
  expect(unseal("plaid-client:3:owner", copy.credentials as string)).toEqual({ client: "c", secret: "s" });
  expect(() => unseal("plaid-client:2:owner", copy.credentials as string)).toThrow();
  expect(await pilot(4)).toBeNull();
  expect(db.pilots).toHaveLength(3);
});

it("doesn't take the keys from a deleted budget, or give them to one", async () => {
  db.premium = true;
  db.budgets = [{ id: 1, owner_id: "owner", deleted_at: "2026-12-01" }, { id: 3, owner_id: "owner", deleted_at: null }, { id: 5, owner_id: "owner", deleted_at: "2026-12-01" }];
  expect(await pilot(3)).toBeNull();
  expect(await pilot(5)).toBeNull();
});
