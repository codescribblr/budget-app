import { describe, expect, it } from "vitest";
import { describeAccounts, type AccountCheck } from "../agents/account-status";
import { accountNeeds, uncheckedDays, withoutSecrets } from "../agents/account-checks";

const TODAY = "2026-12-28";
const LIMITS = { today: TODAY, balance_days: 0, loan_and_asset_days: 7, feed_days: 2 };
const noon = (day: string) => `2026-12-${day}T17:00:00.000Z`;
let ids = 0;
const check = (more: Partial<AccountCheck>): AccountCheck => ({
  id: ++ids, kind: "bank_account", record_id: 1, topic: "balance", result: "verified", observed_at: noon("28"), balance: 5, covers_from: null, covers_to: null,
  added: null, duplicates: null, pending: null, source: null, problem: null, note: null, checked_at: more.observed_at ?? noon("28"), ...more,
});
const row = { id: 1, revision: "r", updated_at: noon("20"), name: "It" };
const mapping = { remote: "x", name: "x", mask: "1234", kind: "checking", target: 1, cursor: null };
const feed = (item: object, map: object) => [{ institution: "Made-up Bank", lifecycle: "active", status: "connected", error_code: null, last_success: noon("28"), mappings: [{ ...mapping, ...map }], ...item }];
const fresh = { balanceSnapshot: { amount: 5, asOf: noon("27") }, transactionsAsOf: noon("27") };

function needs(checks: AccountCheck[] = [], { feeds = [], days = [], limits = {}, account = {} }: { feeds?: object[]; days?: { from: string; to: string }[]; limits?: object; account?: object } = {}) {
  const [record] = describeAccounts({ accounts: [{ ...row, balance: 5, account_type: "checking", ...account }], cards: [], loans: [], assets: [] }, feeds as never, checks);
  return accountNeeds(record, checks, days, { ...LIMITS, ...limits });
}
const asset = (more: object, checks: AccountCheck[] = []) => {
  const [record] = describeAccounts({ accounts: [], cards: [], loans: [], assets: [{ ...row, current_value: 5, ...more }] }, [], checks);
  return accountNeeds(record, checks, [], LIMITS);
};

describe("days nobody checked", () => {
  const missed = (checked: [string, string][]) => uncheckedDays(checked.map(([from, to]) => ({ from, to })), TODAY, "2026-12-27").map(({ from, to }) => `${from} ${to}`);
  it("start 30 days back for an account that was never checked", () => expect(missed([])).toEqual(["2026-11-28 2026-12-27"]));
  it.each<[string, [string, string][], string[]]>([
    ["none", [["2026-11-20", "2026-12-27"]], []],
    ["none when today is covered too", [["2026-11-20", "2026-12-28"]], []],
    ["the newest ones", [["2026-11-20", "2026-12-20"]], ["2026-12-21 2026-12-27"]],
    ["the rest of the first 30 days, after a check of only the last few", [["2026-12-24", "2026-12-27"]], ["2026-11-28 2026-12-23"]],
    ["one in the middle, in any order", [["2026-12-10", "2026-12-27"], ["2026-11-20", "2026-12-08"]], ["2026-12-09 2026-12-09"]],
    ["the ones around a short check", [["2026-11-20", "2026-12-20"], ["2026-12-05", "2026-12-06"], ["2026-12-23", "2026-12-23"]], ["2026-12-21 2026-12-22", "2026-12-24 2026-12-27"]],
    ["at most 90 days", [["2023-01-01", "2023-12-31"]], ["2026-09-29 2026-12-27"]],
  ])("are %s", (_what, checked, expected) => expect(missed(checked)).toEqual(expected));
});

describe("what an account needs", () => {
  const status = (...args: Parameters<typeof needs>) => needs(...args).status;
  const covered = [{ from: "2026-11-20", to: "2026-12-27" }];

  it("is a look at both when nobody has looked, and each goes forward by itself", () => {
    expect(status()).toBe("check_both");
    expect(status([check({})])).toBe("check_transactions");
    expect(status([], { days: covered })).toBe("check_balance");
    expect(status([check({})], { days: covered })).toBe("current");
  });

  it("depends on how old a balance may be", () => {
    const old = [check({ observed_at: noon("27") })];
    expect(needs(old).balance.status).toBe("due");
    expect(needs(old, { limits: { balance_days: 1 } }).balance.status).toBe("current");
    // 11 at night on the 27th in New York is already the 28th in London.
    expect(needs([check({ observed_at: "2026-12-28T04:00:00Z" })]).balance.status).toBe("due");
  });

  it("is a new look when the balance was changed after the last one, but not when something else was", () => {
    const changed = { updated_at: "2026-12-28T18:00:00Z" };
    expect(needs([check({})], { account: { ...changed, balance: 6 } }).balance.status).toBe("due");
    expect(needs([check({})], { account: changed }).balance.status).toBe("current");
  });

  it.each<[string, string, string, object, object]>([
    ["works", "current", "current", {}, fresh],
    ["updates only transactions", "due", "current", {}, { ...fresh, holdBalance: true }],
    ["doesn't say how old its data is", "unknown", "unknown", {}, { balanceSnapshot: { amount: 5, asOf: null }, transactionsAsOf: null }],
    ["is retrying, with recent data", "current", "current", { status: "retry" }, fresh],
    ["has only old data", "due", "due", {}, { balanceSnapshot: { amount: 5, asOf: noon("20") }, transactionsAsOf: noon("20") }],
    ["stopped syncing", "current", "due", { last_success: noon("20") }, fresh],
    ["is paused", "due", "due", { lifecycle: "paused" }, fresh],
    ["was disconnected", "due", "due", { lifecycle: "disconnected" }, fresh],
  ])("follows a bank feed that %s", (_what, balance, transactions, item, map) => {
    const result = needs([], { feeds: feed(item, map) });
    expect([result.balance.status, result.transactions.status]).toEqual([balance, transactions]);
  });

  it("is a new look when a bank feed that works shows another balance", () => {
    expect(needs([], { feeds: feed({}, fresh), account: { balance: 6 } }).balance).toMatchObject({ status: "due", why: expect.stringContaining("another balance") });
  });

  it("starts where a bank feed stopped, and early enough for a purchase that posted late", () => {
    const { transactions, problems } = needs([], { feeds: feed({ status: "reconnect", error_code: "ITEM_LOGIN_REQUIRED" }, { transactionsAsOf: noon("20") }) });
    expect(transactions).toMatchObject({ unchecked_days: [{ from: "2026-12-20", to: "2026-12-27" }], check_days: { from: "2026-12-10", to: "2026-12-27" } });
    expect(problems).toEqual([{ from: "bank_feed", problem: "sign_in_needed", code: "ITEM_LOGIN_REQUIRED" }]);
  });

  it("says what failed, until a later look works", () => {
    const failed = check({ result: "failed", problem: "sign_in_needed", observed_at: noon("27") });
    expect(needs([failed])).toMatchObject({ balance: { status: "due" }, problems: [{ topic: "balance", problem: "sign_in_needed" }] });
    expect(needs([failed, check({})]).problems).toBeUndefined();
    expect(needs([failed, check({ observed_at: noon("26") })]).problems).toHaveLength(1);
  });

  it("is nothing while the person wants it skipped", () => {
    const skip = [check({ result: "skip", observed_at: null }), check({ result: "skip", topic: "transactions", observed_at: null })];
    expect(status(skip)).toBe("skipped");
    expect(status([...skip, check({ result: "resume", observed_at: null })])).toBe("check_balance");
  });

  it("is nothing when no bank shows it", () => {
    expect(status([], { account: { account_type: "cash" } })).toBe("not_needed");
    expect(asset({ asset_type: "vehicle" }).status).toBe("not_needed");
    expect(asset({ asset_type: "real_estate", rentcast_enabled: true }).status).toBe("not_needed");
    expect(asset({ asset_type: "investment" }).status).toBe("check_balance");
    // Someone checked it before, so it can be checked.
    expect(asset({ asset_type: "other" }, [check({ kind: "other_asset", observed_at: "2026-12-10T17:00:00Z" })]).status).toBe("check_balance");
  });
});

it("notes keep dates and the last four digits, and nothing longer", () => {
  expect(withoutSecrets("Card ending 4821, seen 2026-12-28, code 123456")).toBe("Card ending 4821, seen 2026-12-28, code (removed)");
  expect(withoutSecrets("4111 1111 1111 1111 and 1234-56-7890")).toBe("(removed) and (removed)");
  expect(withoutSecrets("cookie abcdefghijklmnopqrstuvwxyz0")).toBe("cookie (removed)");
});
