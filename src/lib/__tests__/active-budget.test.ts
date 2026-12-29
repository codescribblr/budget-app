import { beforeEach, describe, expect, it, vi } from "vitest";
import { runWithExternalApiContext } from "../external-api/operation-context";
import type { ExternalApiContext } from "../external-api/types";

// A made-up person who owns budgets 1 and 2, can edit 3, and has nothing to do with 4. They deleted 5.
const ME = "11111111-1111-4111-8111-111111111111";
const request = vi.hoisted(() => ({ headers: new Headers(), cookie: undefined as string | undefined }));
const profile = { user_id: ME, default_budget_id: null as number | null };
const db = vi.hoisted(() => ({ sent: [] as { method: string; table: string; params: URLSearchParams }[], down: "" }));
const budgets = [
  { id: 1, owner_id: ME, deleted_at: null }, { id: 2, owner_id: ME, deleted_at: null },
  { id: 3, owner_id: "other", deleted_at: null }, { id: 4, owner_id: "other", deleted_at: null },
  { id: 5, owner_id: ME, deleted_at: "2026-01-01" },
];
const members = [{ id: 1, account_id: 3, user_id: ME, status: "active", role: "editor" }];
/** Accounts 10 and 20 are in budgets 1 and 2. */
const accounts = [{ id: 10, account_id: 1, name: "Everyday", balance: 5 }, { id: 20, account_id: 2, name: "Shop", balance: 5 }];

vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({ get: () => request.cookie ? { value: request.cookie } : undefined, set: () => {} }),
}));
vi.mock("react", async (original) => ({ ...(await original<object>()), cache: (fn: unknown) => fn }));
vi.mock("@/lib/supabase/server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const answer = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname.startsWith("/auth/")) return Response.json({ id: ME });
    const table = url.pathname.split("/").pop()!;
    db.sent.push({ method: init.method ?? "GET", table, params: url.searchParams });
    if (table === db.down) return Response.json({ message: "The database can't answer" }, { status: 500 });
    const all: Record<string, unknown>[] = { budget_accounts: budgets, account_users: members, user_profiles: [profile], accounts }[table] ?? [];
    let rows = all.filter((row) => [...url.searchParams].every(([key, value]) => key === "budget_accounts.deleted_at" ? budgets.find(({ id }) => id === row.account_id)?.deleted_at === null : !(key in row) || value === `eq.${row[key]}` || value.startsWith("in.") && value.slice(4, -1).split(",").includes(String(row[key])) || (value === "is.null" && row[key] === null)));
    const limit = Number(url.searchParams.get("limit"));
    if (limit) rows = rows.slice(0, limit);
    const headers = { "content-range": `0-0/${rows.length}` };
    if (init.method === "HEAD") return new Response(null, { headers });
    if (!new Headers(init.headers).get("accept")?.includes("pgrst.object")) return Response.json(rows, { headers });
    return rows.length ? Response.json(rows[0]) : Response.json({ code: "PGRST116", message: "No rows", details: "The result contains 0 rows" }, { status: 406 });
  };
  const client = () => {
    const made = createClient("https://db.test", "key", { global: { fetch: answer as typeof fetch } });
    made.auth.getUser = (async () => ({ data: { user: { id: ME } }, error: null })) as unknown as typeof made.auth.getUser;
    return made;
  };
  return { createServiceRoleClient: client, createClient: async () => client() };
});

const { getActiveAccountId, getUserAccounts, tabBudgetUnavailable, userHasAccountWriteAccess, userHasOwnAccount } = await import("../account-context");
const queries = await import("../supabase-queries");

function open({ tab, cookie, chosen = null }: { tab?: string; cookie?: string; chosen?: number | null }) {
  profile.default_budget_id = chosen;
  request.headers = new Headers(tab === undefined ? {} : { "x-budget-id": tab });
  request.cookie = cookie;
}
beforeEach(() => { db.sent = []; db.down = ""; open({}); });

describe("the budget a request is for", () => {
  it.each([
    ["the tab's, over the cookie", { tab: "2", cookie: "1" }, 2],
    ["one shared with them", { tab: "3", cookie: "1" }, 3],
    ["the cookie's, when no tab is named", { cookie: "2" }, 2],
    ["the oldest they own, with neither", {}, 1],
    ["the oldest they own, when the cookie's was deleted", { cookie: "5" }, 1],
    ["their default, with neither", { chosen: 2 }, 2],
    ["their default, when the cookie's was deleted", { cookie: "5", chosen: 2 }, 2],
    ["the cookie's, over their default", { cookie: "1", chosen: 2 }, 1],
    ["the oldest they own, when their default was deleted", { chosen: 5 }, 1],
    ["the oldest they own, when they lost their default", { chosen: 4 }, 1],
  ])("is %s", async (_, from, expected) => {
    open(from);
    expect(await getActiveAccountId()).toBe(expected);
    expect(await tabBudgetUnavailable()).toBe(false);
  });

  it.each([["someone else's", "4"], ["a deleted one", "5"], ["not a budget", "1 or 2"], ["too big to be one", "99999999999999999999"], ["empty", ""]])("is none, never another one, when the tab names %s", async (_, tab) => {
    open({ tab, cookie: "1" });
    expect(await getActiveAccountId()).toBeNull();
    expect(await tabBudgetUnavailable()).toBe(true);
  });

  it.each([
    ["the tab's budget", { tab: "3", cookie: "1" }, "budget_accounts"], ["membership in it", { tab: "3", cookie: "1" }, "account_users"],
    ["the cookie's budget", { cookie: "3" }, "account_users"], ["the default", { chosen: 2 }, "user_profiles"], ["the oldest", {}, "budget_accounts"],
  ])("is an error, never none or another one, when %s can't be looked up", async (_, from, table) => {
    open(from);
    db.down = table;
    await expect(getActiveAccountId()).rejects.toThrow();
  });

  it("is none, not a deleted one they were never removed from, when that's all they have", async () => {
    const before = [...members], owners = budgets.map(({ owner_id }) => owner_id);
    budgets.forEach((budget) => { budget.owner_id = "other"; });
    members.splice(0, members.length, { ...before[0], account_id: 5 });
    try {
      expect(await getActiveAccountId()).toBeNull();
      members.push({ ...before[0], account_id: 3 });
      expect(await getActiveAccountId()).toBe(3);
    } finally {
      budgets.forEach((budget, n) => { budget.owner_id = owners[n]; });
      members.splice(0, members.length, ...before);
    }
  });

  it("is always an API key's own, whatever the header says", async () => {
    open({ tab: "1", cookie: "1" });
    const key = { apiKeyId: "k", keyName: "Key", budgetAccountId: 2, createdBy: ME, permissions: [] } as unknown as ExternalApiContext;
    expect(await runWithExternalApiContext(key, () => getActiveAccountId())).toBe(2);
  });
});

describe("somebody's budgets", () => {
  it("are listed oldest first, their own before the ones shared with them", async () => {
    expect((await getUserAccounts()).map(({ accountId }) => accountId)).toEqual([1, 2, 3]);
    expect(db.sent.filter(({ params }) => params.has("order")).map(({ params }) => params.get("order"))).toEqual(["id.asc", "account_id.asc"]);
  });

  it.each(["budget_accounts", "account_users"])("aren't an empty list when %s can't be read", async (table) => {
    db.down = table;
    await expect(getUserAccounts()).rejects.toThrow();
  });

  it("aren't reported as none, or as only to look at, when they can't be checked", async () => {
    db.down = "budget_accounts";
    await expect(userHasOwnAccount()).rejects.toThrow();
    await expect(userHasAccountWriteAccess(1)).rejects.toThrow();
  });
});

describe("one record", () => {
  it("opens only in its own budget", async () => {
    open({ tab: "1" });
    expect(await queries.getAccountById(10)).toMatchObject({ name: "Everyday" });
    expect(await queries.getAccountById(20)).toBeNull();
  });

  it.each([
    ["deleteAccount", "accounts"], ["deleteCreditCard", "credit_cards"], ["deleteNonCashAsset", "non_cash_assets"],
    ["deleteLoan", "loans"], ["deletePendingCheck", "pending_checks"], ["deleteMerchantMapping", "merchant_mappings"],
  ] as const)("%s names the tab's budget", async (name, table) => {
    open({ tab: "1", cookie: "2" });
    await queries[name](20);
    const sent = db.sent.filter((s) => s.table === table && s.method === "DELETE");
    expect(sent.map((s) => s.params.get("account_id"))).toEqual(["eq.1"]);
  });

  it.each([
    ["updateAccount", "accounts"], ["updateCreditCard", "credit_cards"], ["updateNonCashAsset", "non_cash_assets"], ["updateLoan", "loans"],
  ] as const)("%s names the tab's budget", async (name, table) => {
    open({ tab: "1", cookie: "2" });
    await queries[name](20, { name: "Changed" }).catch(() => null);
    const sent = db.sent.filter((s) => s.table === table && s.method === "PATCH");
    expect(sent.map((s) => s.params.get("account_id"))).toEqual(["eq.1"]);
  });
});
