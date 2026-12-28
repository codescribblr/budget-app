import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapAccounts, sealedAccess, sync } from "../service";
import type { BankAccount, Call, Item } from "../provider";

const rpc = vi.hoisted(() => vi.fn());
const account = vi.hoisted(() => ({ updatedAt: "", looks: [] as object[] }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    rpc: (name: string, input: unknown) =>
      name === "latest_account_checks" ? { data: account.looks } : rpc(name, input),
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
                      updated_at: account.updatedAt,
                    },
                    {
                      id: 2,
                      name: "Other checking",
                      account_type: "checking",
                      updated_at: account.updatedAt,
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
let bankStatus: unknown;
const call = vi.fn(async (path: string) => {
  switch (path) {
    case "/item/get":
      return {
        item: { item_id: "test" },
        status: bankStatus,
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
  account.updatedAt = "2026-11-30T00:00:00Z";
  account.looks = [];
  bankStatus = { transactions: { last_successful_update: asOf } };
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
it.each([
  ["bank_account", "balance", "2026-12-01T12:00:00Z", null],
  ["bank_account", "balance", "2026-12-01T07:00:00Z", 40],
  ["bank_account", "transactions", "2026-12-01T12:00:00Z", 40],
  ["loan", "balance", "2026-12-01T12:00:00Z", 40],
])("never replaces what someone saw at the bank later (%s %s %s)", async (kind, topic, observed_at, current) => {
  account.looks = [{ kind, record_id: 1, topic, result: "verified", observed_at }];
  await sync(pilot, item, { force: true });
  expect(rpc.mock.calls[0][1].p_updates[0].current).toBe(current);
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

describe("when Plaid does not say when it read the bank", () => {
  const earlier = "2026-12-02T12:00:00.000Z";
  beforeEach(() => {
    bankStatus = { transactions: null };
  });
  it.each([
    null,
    {},
    { transactions: null },
    { transactions: { last_successful_update: null } },
  ])("applies a changed balance once with status %j", async (status) => {
    bankStatus = status;
    account.updatedAt = earlier;
    item.mappings[0].balanceSnapshot = { amount: 29, asOf: earlier };
    await sync(pilot, item, { force: true });
    const applied = rpc.mock.calls[0][1];
    const snapshot = applied.p_mappings[0].balanceSnapshot;
    expect(applied.p_updates[0].current).toBe(40);
    expect(snapshot).toEqual({
      amount: 40,
      asOf: null,
      since: applied.p_observed,
    });

    // The same amount on the next sync must not replace a later manual edit.
    account.updatedAt = new Date(Date.now() + 60_000).toISOString();
    item.mappings = applied.p_mappings;
    await sync(pilot, item, { force: true });
    const next = rpc.mock.calls[1][1];
    expect(next.p_updates[0].current).toBeNull();
    expect(next.p_mappings[0].balanceSnapshot).toEqual(snapshot);
  });
  it("accepts the first balance", async () => {
    await sync(pilot, item);
    expect(rpc.mock.calls[0][1].p_updates[0].current).toBe(40);
  });
  it("keeps the date of an unchanged balance", async () => {
    item.mappings[0].balanceSnapshot = { amount: 40, asOf: earlier };
    account.updatedAt = "2026-12-03T00:00:00Z";
    await sync(pilot, item, { force: true });
    const applied = rpc.mock.calls[0][1];
    expect(applied.p_updates[0].current).toBeNull();
    expect(applied.p_mappings[0].balanceSnapshot).toEqual({
      amount: 40,
      asOf: null,
      since: earlier,
    });
  });
  it("records a changed balance without applying it while updates are paused", async () => {
    item.mappings[0].holdBalance = true;
    item.mappings[0].balanceSnapshot = { amount: 29, asOf: earlier };
    await sync(pilot, item, { force: true });
    const applied = rpc.mock.calls[0][1];
    expect(applied.p_updates[0].current).toBeNull();
    expect(applied.p_mappings[0].balanceSnapshot.amount).toBe(40);
  });
  it("applies the same balance to a newly matched account", async () => {
    item.mappings[0].balanceSnapshot = { amount: 40, asOf: null, since: earlier };
    account.updatedAt = "2026-12-03T00:00:00Z";
    await mapAccounts(pilot, item, [
      { remote: "remote", target: 2, holdBalance: false },
    ]);
    item.mappings = rpc.mock.calls[0][1].p_mappings;
    await sync(pilot, item, { force: true });
    expect(rpc.mock.calls[1][1].p_updates[0].current).toBe(40);
  });
});
it("does not make a live balance request when bank data is old or undated", async () => {
  item.mappings[0].balanceSnapshot = { amount: 40, asOf: "2026-01-01T00:00:00Z" };
  await sync(pilot, item, { force: true });
  bankStatus = null;
  await sync(pilot, item, { force: true });
  expect(call.mock.calls.map(([path]) => path)).not.toContain(
    "/accounts/balance/get",
  );
});
