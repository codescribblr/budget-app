import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sealedAccess, sync } from "../service";
import type { BankAccount, Call, Item } from "../provider";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    rpc,
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        then: (done: (result: unknown) => void) =>
          done({
            data:
              table === "accounts"
                ? [
                    {
                      id: 1,
                      name: "Checking",
                      account_type: "checking",
                      updated_at: "2026-11-30T00:00:00Z",
                    },
                  ]
                : [],
          }),
      };
      return query;
    },
  }),
}));

const asOf = "2026-12-01T08:00:00.000Z";
const bank: BankAccount = {
  account_id: "remote",
  type: "depository",
  subtype: "checking",
  name: "Checking",
  mask: null,
  balances: {
    current: 50,
    available: 40,
    limit: null,
    iso_currency_code: "USD",
  },
};
let item: Item;
const call = vi.fn(async (path: string) => {
  switch (path) {
    case "/item/get":
      return {
        item: { item_id: "test" },
        status: { transactions: { last_successful_update: asOf } },
      };
    case "/accounts/get":
    case "/accounts/balance/get":
      return { accounts: [bank] };
    case "/transactions/sync":
      return {
        added: [],
        modified: [],
        removed: [],
        next_cursor: "next",
        has_more: false,
      };
    default:
      throw Error(path);
  }
});
const pilot = { budget: 1, owner: "owner", call: call as Call };
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
  rpc.mockResolvedValue({ data: true });
  item = {
    id: "id",
    account_id: 1,
    institution: "Bank",
    institution_id: "bank",
    item_id: "test",
    access_secret: sealedAccess(1, "test", "token"),
    client_user_id: "owner",
    mappings: [
      {
        remote: "remote",
        name: "Checking",
        mask: null,
        kind: "checking",
        target: 1,
        cursor: null,
      },
    ],
    revision: "revision",
    status: "connected",
    error_code: null,
    last_success: null,
  };
});
afterEach(() => vi.unstubAllEnvs());

it.each([{}, { force: true }, { force: true, repaired: true }])(
  "uses the cached bank balance for sync %j",
  async (options) => {
    await sync(pilot, item, options);
    expect(call.mock.calls.map(([path]) => path)).toEqual([
      "/item/get",
      "/accounts/get",
      "/transactions/sync",
    ]);
    const applied = rpc.mock.calls[0][1];
    expect(applied.p_mappings[0].balanceSnapshot).toEqual({ amount: 40, asOf });
    expect(applied.p_updates[0].current).toBe(40);
  },
);
it("keeps a newer balance when a webhook replays older bank data", async () => {
  const snapshot = { amount: 29, asOf: "2026-12-02T12:00:00.000Z" };
  item.mappings[0].balanceSnapshot = snapshot;
  await sync(pilot, item, { force: true });
  const applied = rpc.mock.calls[0][1];
  expect(applied.p_mappings[0].balanceSnapshot).toEqual(snapshot);
  expect(applied.p_updates[0].current).toBeNull();
});
it("calls the live endpoint once on request and respects paused balance updates", async () => {
  item.mappings[0].holdBalance = true;
  await sync(pilot, item, { liveBalance: true });
  expect(call.mock.calls.map(([path]) => path)).toEqual([
    "/item/get",
    "/accounts/balance/get",
    "/transactions/sync",
  ]);
  const applied = rpc.mock.calls[0][1];
  expect(applied.p_mappings[0].balanceSnapshot).toEqual({
    amount: 40,
    asOf: applied.p_observed,
  });
  expect(applied.p_updates[0].current).toBeNull();
});
