import { describe, expect, it } from "vitest";
import { balanceAge, describeAccounts, feedFor, type AccountCheck } from "../agents/account-status";
import { planBalance } from "../agents/change-balances";

const NOW = Date.parse("2026-12-28T13:00:00Z");
const SAVED = "2026-12-25T12:00:00.000Z";
const row = { revision: "r", updated_at: SAVED };
const records = describeAccounts(
  {
    accounts: [{ ...row, id: 1, name: "Checking", balance: "1000.00" }, { ...row, id: 2, name: "Joint", balance: 5 }, { ...row, id: 3, name: "joint ", balance: 6 }],
    // 200 is still pending: it lowers the available credit, but isn't owed yet.
    cards: [{ ...row, id: 1, name: "Card", credit_limit: 10000, available_credit: 8800, current_balance: 1000 }, { ...row, id: 2, name: "Overpaid", credit_limit: 100, available_credit: 150, current_balance: -50 }],
    loans: [{ ...row, id: 1, name: "Mortgage", balance: 72600 }],
    assets: [{ ...row, id: 1, name: "Brokerage", current_value: 30000 }],
  },
  [],
  []
);
const plan = (item: object) => planBalance(records, item as never, NOW);
const card = (item: object) => plan({ kind: "credit_card", id: 1, ...item });

describe("a balance an agent sends", () => {
  it("leaves pending charges on a card alone", () => {
    expect(card({ balance: 1000 }).status).toBe("unchanged");
    expect(card({ balance: 1500 }).proposed).toEqual({ balance: 1500, available_credit: 8300, credit_limit: 10000 });
    expect(card({ balance: 1000, credit_limit: 12000 }).proposed).toEqual({ balance: 1000, available_credit: 10800, credit_limit: 12000 });
    expect(card({ balance: 1000.1, available_credit: 7999.95 }).proposed).toEqual({ balance: 1000.1, available_credit: 7999.95, credit_limit: 10000 });
  });

  it.each([
    ["the wrong account's name", { kind: "bank_account", id: 1, name: "Joint", balance: 1 }, 'is named "Checking", not "Joint"'],
    ["a name two accounts share", { kind: "bank_account", name: "Joint", balance: 1 }, "More than one bank account"],
    ["part of a name", { kind: "bank_account", name: "Check", balance: 1 }, "Use the exact name"],
    ["an id of another kind", { kind: "loan", id: 2, balance: 1 }, "No loan has the id 2"],
    ["nothing to find it by", { kind: "loan", balance: 1 }, "Send the id or name"],
    ["a loan below zero", { kind: "loan", id: 1, balance: -1 }, "below zero"],
    ["available credit for a loan", { kind: "loan", id: 1, balance: 1, available_credit: 1 }, "Only a credit card"],
    ["a time in the future", { kind: "loan", id: 1, balance: 1, observed_at: "2026-12-28T13:06:00Z" }, "in the future"],
  ])("is refused with %s", (_what, item, says) => {
    expect(plan(item)).toMatchObject({ status: "invalid", message: expect.stringContaining(says) });
  });

  it("is skipped when Jarback has a newer one, even if it also expected another balance", () => {
    const old = { kind: "loan", id: 1, balance: 72500, observed_at: "2026-12-25T11:59:00Z" };
    expect(plan(old).status).toBe("stale");
    expect(plan({ ...old, expected_balance: 1 }).status).toBe("stale");
    expect(plan({ ...old, observed_at: "2026-12-25T07:00:00-05:00" }).status).toBe("would_update");
  });

  it("conflicts when Jarback's balance isn't what the agent saw, unless it is already right", () => {
    expect(plan({ kind: "loan", id: 1, balance: 72500, expected_balance: 72601 }).status).toBe("conflict");
    expect(plan({ kind: "loan", id: 1, balance: 72600, expected_balance: 72700 }).status).toBe("unchanged");
    // get_accounts shows this card as owing 0.
    expect(plan({ kind: "credit_card", id: 2, balance: 10, expected_balance: 0 }).status).toBe("would_update");
  });
});

describe("the bank feed for an account", () => {
  const mapping = { remote: "secret", name: "x", mask: "1234", kind: "checking", target: 1, cursor: "secret" };
  const item = (more: object = {}, map: object = {}) =>
    ({ institution: "Sample Bank", lifecycle: "active", status: "connected", error_code: null, last_success: SAVED, mappings: [{ ...mapping, ...map }], ...more }) as never;
  const state = (...rows: never[]) => feedFor(rows, "bank_account", 1).feed;

  it.each([
    [{}, "connected"], [{ status: "mapping" }, "connected"], [{ status: "retry" }, "retrying"], [{ status: "reconnect" }, "needs_sign_in"],
    [{ lifecycle: "paused" }, "paused"], [{ lifecycle: "disconnected" }, "disconnected"], [{ status: "something new" }, "unknown"],
  ])("%j is %s", (more, expected) => expect(state(item(more)).state).toBe(expected));

  it("says separately whether it updates the balance and the transactions", () => {
    expect(state(item({}, { holdBalance: true }))).toMatchObject({ updates_balance: false, updates_transactions: true });
    expect(state(item({ lifecycle: "paused" }))).toMatchObject({ updates_balance: false, updates_transactions: false });
  });

  it("is not connected without a match, and a card never takes a bank account's", () => {
    expect(state().state).toBe("not_connected");
    expect(state(item({}, { target: null, excluded: true })).state).toBe("not_connected");
    expect(feedFor([item()], "credit_card", 1).feed.state).toBe("not_connected");
    expect(feedFor([item()], "loan", 1).feed.state).toBe("not_connected");
  });

  it("uses the one still running when an account was linked twice, and gives away nothing private", () => {
    const feed = state(item({ lifecycle: "disconnected" }), item({ institution: "New" }));
    expect(feed).toMatchObject({ state: "connected", bank: "New", account_ending: "1234", balance_as_of: null, transactions_as_of: null });
    expect(JSON.stringify(feed)).not.toContain("secret");
  });
});

describe("when a balance was last known to be right", () => {
  const none = feedFor([], "loan", 1).feed;
  const check = (observed_at: string, checked_at: string) => ({ observed_at, checked_at, source: "bank_website" }) as AccountCheck;
  const age = (found?: AccountCheck, feed = none, amount: number | null = null) => balanceAge({ updated_at: SAVED, balance: 5 }, found, feed, amount);

  it("is when it was saved, or when it was last checked if nothing changed it after that", () => {
    expect(age()).toEqual({ as_of: SAVED, source: null });
    expect(age(check("2026-12-25T11:50:00.000Z", SAVED))).toEqual({ as_of: "2026-12-25T11:50:00.000Z", source: "bank_website" });
    expect(age(check("2026-12-24T11:50:00.000Z", "2026-12-24T12:00:00Z"))).toEqual({ as_of: SAVED, source: null });
  });

  it("stays the same when only the name changed after the check", () => {
    const before = "2026-12-20T11:50:00.000Z";
    expect(age({ ...check(before, "2026-12-20T12:00:00Z"), balance: 5 })).toEqual({ as_of: before, source: "bank_website" });
    expect(age({ ...check(before, "2026-12-20T12:00:00Z"), balance: 6 })).toEqual({ as_of: SAVED, source: null });
  });

  it("is newer when a bank feed that updates it shows the same amount later", () => {
    const feed = { ...none, updates_balance: true, balance_as_of: "2026-12-27T00:00:00.000Z" };
    expect(age(undefined, feed, 5)).toEqual({ as_of: "2026-12-27T00:00:00.000Z", source: "bank_feed" });
    expect(age(undefined, feed, 6).as_of).toBe(SAVED);
    expect(age(undefined, { ...feed, updates_balance: false }, 5).as_of).toBe(SAVED);
  });
});
