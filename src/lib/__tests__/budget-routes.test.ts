import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/** Made-up people. The owner has budgets 1 and 2, shares 1 with the guest, and deleted 3 lately and 4 long ago. The guest owns 5. */
type Row = Record<string, unknown>;
const at = vi.hoisted(() => ({ who: "owner", tab: undefined as string | undefined, cookie: undefined as string | undefined, down: "", tables: {} as Record<string, Record<string, unknown>[]>, rpc: [] as [string, Record<string, unknown>][], deletedLogins: [] as string[] }));
/** Stripe, and everything that was canceled or deleted, in order. */
const stripe = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn(), cancel: vi.fn(), checkouts: vi.fn(), log: [] as string[] }));
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const revision = "0b0e1c2d-1111-4222-8333-444455556666";
function fresh() {
  Object.assign(at, { who: "owner", tab: undefined, cookie: undefined, down: "", rpc: [], deletedLogins: [], tables: {
    budget_accounts: ([[1, "owner", "Home", null], [2, "owner", "Rentals", null], [3, "owner", "Old", ago(3)], [4, "owner", "Older", ago(40)], [5, "guest", "Theirs", null]] as const)
      .map(([id, owner_id, name, deleted_at]) => ({ id, public_id: `p${id}`, owner_id, name, color: "green", deleted_at, revision })),
    account_users: [[1, "owner"], [2, "owner"], [1, "guest"], [5, "guest"]].map(([account_id, user_id], n) => ({ id: n + 1, account_id, user_id, status: "active", role: user_id === "guest" && account_id === 1 ? "editor" : "owner" })),
    user_profiles: [], user_subscriptions: [{ user_id: "owner", tier: "premium", status: "active", stripe_customer_id: "cus_1" }], transactions: [{ id: 1, budget_account_id: 1 }, { id: 2, budget_account_id: 3 }],
  } });
}
const matches = (row: Row, params: URLSearchParams) => [...params].every(([key, test]) => {
  if (!(key in row)) return true;
  const [, how, value] = test.match(/^(\w+)\.(.*)$/)!, held = row[key];
  if (how === "eq") return String(held) === value;
  if (how === "is") return held === null;
  if (how === "in") return value.slice(1, -1).split(",").includes(String(held));
  if (how === "gt") return held !== null && String(held) > value;
  throw new Error(`This stand-in doesn't know ${test}`);
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(at.tab ? { "x-budget-id": at.tab } : {}),
  cookies: async () => ({ get: () => at.cookie ? { value: at.cookie } : undefined, set: (_: string, value: string) => { at.cookie = value; }, delete: () => { at.cookie = undefined; } }),
}));
vi.mock("react", async (original) => ({ ...(await original<object>()), cache: (fn: unknown) => fn }));
vi.mock("@/lib/stripe", () => ({ getStripe: stripe.get }));
vi.mock("@/lib/plaid/service", () => ({ finishDisconnects: async () => {} }));
vi.mock("@/lib/premium-feature-setup", () => ({ setupPremiumFeatures: async () => {} }));
vi.mock("@/lib/subscription-access-control", () => ({ startNewBudget: async () => {} }));
vi.mock("@/lib/supabase/server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const answer = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input)), table = url.pathname.split("/").pop()!, method = init.method ?? "GET";
    if (table === at.down || at.down === `${method} ${table}`) return Response.json({ message: "The database can't answer" }, { status: 500 });
    if (url.pathname.includes("/rpc/")) {
      const sent = JSON.parse(String(init.body));
      at.rpc.push([table, sent]);
      if (table !== "create_budget") return Response.json(table === "budget_limit" ? 5 : { id: sent.p_budget, name: "Old" });
      at.tables.budget_accounts.push({ id: 9, public_id: "p9", owner_id: sent.p_owner, name: sent.p_name, color: "green", deleted_at: null, revision });
      return Response.json({ id: 9 });
    }
    const rows = (at.tables[table] ?? []).filter((row) => matches(row, url.searchParams));
    if (method === "POST") (at.tables[table] ??= []).push(JSON.parse(String(init.body)));
    if (method === "PATCH" && table === "budget_accounts") stripe.log.push("budget deleted");
    if (method === "PATCH") rows.forEach((row) => Object.assign(row, JSON.parse(String(init.body))));
    if (method === "DELETE") at.tables[table] = (at.tables[table] ?? []).filter((row) => !rows.includes(row));
    const headers = { "content-range": `0-0/${rows.length}` }, joined = url.searchParams.get("select")?.includes("budget_accounts!inner");
    if (method === "HEAD") return new Response(null, { headers });
    if (!new Headers(init.headers).get("accept")?.includes("pgrst.object")) return Response.json(joined ? rows.map((row) => ({ ...row, budget_accounts: at.tables.budget_accounts.find(({ id }) => id === row.account_id) })) : rows, { headers });
    return rows.length ? Response.json(rows[0]) : Response.json({ code: "PGRST116", message: "No rows", details: "The result contains 0 rows" }, { status: 406 });
  };
  const client = () => {
    const made = createClient("https://db.test", "key", { global: { fetch: answer as typeof fetch } });
    made.auth.getUser = (async () => ({ data: { user: { id: at.who } }, error: null })) as unknown as typeof made.auth.getUser;
    made.auth.admin.deleteUser = (async (id: string) => { at.deletedLogins.push(id); stripe.log.push("login deleted"); return { data: {}, error: null }; }) as unknown as typeof made.auth.admin.deleteUser;
    return made;
  };
  return { createServiceRoleClient: client, createClient: async () => client() };
});

const budget = await import("@/app/api/budget-accounts/[id]/route");
const { POST: restore } = await import("@/app/api/budget-accounts/[id]/restore/route");
const { DELETE: leave } = await import("@/app/api/budget-accounts/[id]/leave/route");
const { PUT: makeDefault } = await import("@/app/api/budget-accounts/default/route");
const { GET: manage } = await import("@/app/api/budget-accounts/manage/route");
const { POST: open } = await import("@/app/api/budget-accounts/switch/route");
const { DELETE: deleteLogin } = await import("@/app/api/user/delete-account/route");

type Handler = (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>;
async function send(handler: Handler | ((request: NextRequest) => Promise<Response>), { id = 1, body, method = "POST" }: { id?: number; body?: unknown; method?: string } = {}) {
  const request = new NextRequest("https://app.test/api", { method, ...(body !== undefined && { body: JSON.stringify(body) }) });
  const response = await (handler as Handler)(request, { params: Promise.resolve({ id: String(id) }) });
  return { status: response.status, body: await response.json() };
}
const remove = (id: number, body?: unknown) => send(budget.DELETE, { id, body, method: "DELETE" });
const row = (id: number) => at.tables.budget_accounts.find((held) => held.id === id)!;
const memberships = (id: number) => at.tables.account_users.filter((held) => held.account_id === id);
beforeEach(() => {
  fresh();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.resetAllMocks();
  stripe.log.length = 0;
  stripe.get.mockReturnValue({ subscriptions: { list: stripe.list, cancel: stripe.cancel }, checkout: { sessions: { list: stripe.checkouts, expire: async (id: string) => { stripe.log.push(`${id} expired`); } } } });
  stripe.checkouts.mockResolvedValue({ data: [] });
  stripe.list.mockResolvedValue({ data: [{ id: "sub_1", status: "active" }] });
  stripe.cancel.mockImplementation(async (id: string) => { stripe.log.push(`${id} canceled`); });
});

describe("a budget somebody doesn't own", () => {
  it.each([["a guest", 1, "guest"], ["a stranger", 5, "owner"]])("can't be changed, counted or deleted by %s", async (_, id, who) => {
    at.who = who;
    const before = JSON.stringify(at.tables);
    expect((await send(budget.PUT, { id, body: { name: "Mine now" }, method: "PUT" })).status).toBe(403);
    expect((await send(budget.GET as Handler, { id, method: "GET" })).status).toBe(404);
    expect((await remove(id)).status).toBe(403);
    expect(JSON.stringify(at.tables)).toBe(before);
  });

  it("can't be opened or opened first, unless it's shared with them", async () => {
    expect((await send(open, { body: { accountId: 5 } })).status).toBe(403);
    expect((await send(makeDefault, { body: { accountId: 5 }, method: "PUT" })).status).toBe(403);
    expect([at.cookie, at.tables.user_profiles.length]).toEqual([undefined, 0]);
    at.who = "guest";
    expect((await send(open, { body: { accountId: 1 } })).status).toBe(200);
    expect((await send(makeDefault, { body: { accountId: 1 }, method: "PUT" })).status).toBe(200);
    expect([at.cookie, at.tables.user_profiles[0].default_budget_id]).toEqual(["1", 1]);
  });

  it("isn't among the deleted ones they're shown, and is asked for in their own name", async () => {
    expect((await send(manage)).body.deleted.map(({ id }: { id: number }) => id)).toEqual([3]);
    at.who = "guest";
    expect((await send(manage)).body.deleted).toEqual([]);
    await send(restore, { id: 3 });
    expect(at.rpc.at(-1)).toEqual(["restore_budget", { p_owner: "guest", p_budget: 3 }]);
  });
});

describe("deleting a budget", () => {
  it("keeps the login and the others, and lets everybody out of it", async () => {
    expect(await remove(1)).toMatchObject({ status: 200, body: { isOnlyAccount: false } });
    expect(row(1).deleted_at).toBeTruthy();
    expect([row(2).deleted_at, memberships(1), memberships(2).length]).toEqual([null, [], 1]);
  });

  it("deletes nothing when it turned into their only one, because their login would go too", async () => {
    row(2).deleted_at = ago(0);
    expect(await remove(1)).toMatchObject({ status: 409, body: { code: "changed" } });
    expect(row(1).deleted_at).toBeNull();
  });

  it("deletes nothing when it isn't their only one anymore", async () => {
    expect((await remove(1, { deleteLogin: true, losing: [3] })).body.code).toBe("changed");
    expect(row(1).deleted_at).toBeNull();
  });

  it("deletes nothing with the login until they've been told which deleted budgets go too", async () => {
    row(2).deleted_at = ago(0);
    for (const losing of [undefined, [], [3], "3"]) expect((await remove(1, { deleteLogin: true, losing })).status).toBe(409);
    expect(row(1).deleted_at).toBeNull();
    expect((await remove(1, { deleteLogin: true, losing: [2, 3] })).status).toBe(200);
  });

  it.each(["budget_accounts", "account_users"])("deletes nothing when %s can't be read", async (table) => {
    row(2).deleted_at = ago(0);
    at.down = `GET ${table}`;
    expect((await remove(1)).status).toBeGreaterThanOrEqual(400);
    expect(row(1).deleted_at).toBeNull();
  });

  it("says it's deleted when only tidying up after it failed", async () => {
    at.down = "DELETE account_users";
    expect((await remove(1)).status).toBe(200);
    expect(row(1).deleted_at).toBeTruthy();
  });
});

describe("deleting a login", () => {
  const go = (losing?: unknown) => send(deleteLogin, { body: losing === undefined ? undefined : { losing }, method: "DELETE" });
  it("is refused with a budget open, theirs or shared", async () => {
    expect((await go([3])).status).toBe(400);
    row(5).deleted_at = ago(0);
    at.who = "guest";
    expect((await go([5])).status).toBe(403);
    expect(at.deletedLogins).toEqual([]);
  });

  it("is refused while a budget they weren't told about can still come back", async () => {
    row(1).deleted_at = row(2).deleted_at = ago(0);
    for (const losing of [undefined, [], [1, 2]]) expect(await go(losing)).toMatchObject({ status: 409, body: { code: "changed" } });
    expect([at.deletedLogins, at.tables.transactions.length, row(3).name]).toEqual([[], 2, "Old"]);
    // The one from 40 days ago can't come back, so nobody has to be told.
    expect((await go([1, 2, 3])).status).toBe(200);
    expect([at.deletedLogins, at.tables.transactions, at.tables.budget_accounts.map(({ id }) => id)]).toEqual([["owner"], [], [5]]);
  });

  it.each(["budget_accounts", "account_users"])("is refused when %s can't be read", async (table) => {
    at.down = `${table === "budget_accounts" ? "HEAD" : "GET"} ${table}`;
    expect((await go([1, 2, 3])).status).toBe(500);
    expect(at.deletedLogins).toEqual([]);
  });

  it("leaves what they added to somebody else's budget", async () => {
    at.who = "guest";
    row(5).deleted_at = ago(0);
    at.tables.account_users = memberships(1).filter(({ user_id }) => user_id !== "guest");
    at.tables.categories = [{ id: 1, account_id: 1, user_id: "guest" }, { id: 2, account_id: 5, user_id: "guest" }];
    expect((await go([5])).status).toBe(200);
    expect([at.rpc, at.deletedLogins]).toEqual([[["keep_shared_records", { p_user: "guest" }]], ["guest"]]);
    expect(at.tables.categories.map(({ id }) => id)).toEqual([1]);
  });

  it("deletes nothing when what they added elsewhere can't be kept", async () => {
    row(1).deleted_at = row(2).deleted_at = ago(0);
    at.down = "keep_shared_records";
    const before = JSON.stringify(at.tables);
    expect(await go([1, 2, 3])).toMatchObject({ status: 500, body: { error: expect.stringContaining("other people’s budgets") } });
    expect([JSON.stringify(at.tables), at.deletedLogins]).toEqual([before, []]);
    at.down = "";
    expect((await go([1, 2, 3])).status).toBe(200);
    expect(at.deletedLogins).toEqual(["owner"]);
  });
});

describe("the plan of somebody whose login goes", () => {
  const down = Object.assign(new Error("Stripe is down"), { code: "api_error" }), gone = Object.assign(new Error("No such subscription"), { code: "resource_missing" });
  /** Budget 1 is their only one, and then none is. */
  const only = () => { row(2).deleted_at = ago(0); }, none = () => { only(); row(1).deleted_at = ago(0); };
  const removeOnly = (body = {}) => remove(1, { deleteLogin: true, losing: [2, 3], ...body });
  const removeLogin = () => send(deleteLogin, { body: { losing: [1, 2, 3] }, method: "DELETE" });

  it.each(["active", "trialing", "past_due", "unpaid", "incomplete", "paused"])("is canceled first when it's %s, with no refund", async (status) => {
    none();
    stripe.list.mockResolvedValue({ data: [{ id: "sub_old", status: "canceled" }, { id: "sub_1", status }] });
    expect((await removeLogin()).status).toBe(200);
    expect(stripe.list).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_1" }));
    expect(stripe.cancel).toHaveBeenCalledExactlyOnceWith("sub_1", { prorate: false, invoice_now: false });
    expect(stripe.log).toEqual(["sub_1 canceled", "login deleted"]);
  });

  it("can't start from a checkout that's still open in another tab", async () => {
    none();
    stripe.checkouts.mockResolvedValue({ data: [{ id: "cs_1" }] });
    expect((await removeLogin()).status).toBe(200);
    expect(stripe.checkouts).toHaveBeenCalledWith({ customer: "cus_1", status: "open" });
    expect(stripe.log).toEqual(["cs_1 expired", "sub_1 canceled", "login deleted"]);
  });

  it("goes with an extra one from when each budget had its own", async () => {
    none();
    at.tables.user_subscriptions.push({ user_id: null, account_id: 2, stripe_customer_id: "cus_2" }, { user_id: null, account_id: 5, stripe_customer_id: "cus_guest" });
    stripe.list.mockImplementation(async ({ customer }: { customer: string }) => ({ data: [{ id: `sub of ${customer}`, status: "active" }] }));
    expect((await removeLogin()).status).toBe(200);
    expect(stripe.log).toEqual(["sub of cus_1 canceled", "sub of cus_2 canceled", "login deleted"]);
  });

  it("is canceled before their only budget, which can be tried again when Stripe fails", async () => {
    only();
    stripe.cancel.mockRejectedValueOnce(down);
    expect(await removeOnly()).toMatchObject({ status: 502, body: { code: "plan", error: expect.stringMatching(/nothing was deleted. Please try again/) } });
    expect([row(1).deleted_at, stripe.log]).toEqual([null, []]);
    expect((await removeOnly()).status).toBe(200);
    expect(stripe.log).toEqual(["sub_1 canceled", "budget deleted"]);
  });

  it.each([
    ["can't cancel", () => stripe.cancel.mockRejectedValue(down)],
    ["can't be reached", () => stripe.list.mockRejectedValue(down)],
    ["isn't set up", () => stripe.get.mockImplementation(() => { throw new Error("no key"); })],
  ])("keeps the login when Stripe %s", async (_, given) => {
    none(); given();
    expect(await removeLogin()).toMatchObject({ status: 502, body: { error: expect.stringMatching(/your login wasn’t deleted. Please try again/) } });
    expect([at.deletedLogins, at.tables.transactions.length]).toEqual([[], 2]);
  });

  it.each([
    ["has nothing to cancel", () => stripe.list.mockResolvedValue({ data: [] })],
    ["says it's already gone", () => stripe.cancel.mockRejectedValue(gone)],
    ["no longer has the customer", () => stripe.list.mockRejectedValue(gone)],
  ])("doesn't stop them when Stripe %s", async (_, given) => {
    none(); given();
    expect((await removeLogin()).status).toBe(200);
  });

  it.each([["nothing", []], ["Premium they never paid for", [{ user_id: "owner", tier: "premium", status: "active", stripe_customer_id: null }]]])("isn't looked up in Stripe when they have %s", async (_, plans) => {
    none();
    at.tables.user_subscriptions = plans;
    expect((await removeLogin()).status).toBe(200);
    expect(stripe.get).not.toHaveBeenCalled();
  });

  it("stays when it can't be read, when they have another budget, or when what they saw isn't true anymore", async () => {
    expect((await remove(1)).status).toBe(200);
    fresh(); only();
    expect((await removeOnly({ losing: [3] })).status).toBe(409);
    expect((await removeOnly({ expectedBudgetId: 1, expectedRevision: "22222222-2222-4222-8222-222222222222" })).status).toBe(409);
    expect((await removeLogin()).status).toBe(400);
    expect(row(1).deleted_at).toBeNull();
    none();
    at.down = "user_subscriptions";
    expect((await removeLogin()).status).toBe(500);
    expect([stripe.get.mock.calls, at.deletedLogins]).toEqual([[], []]);
  });
});

describe("leaving a shared budget", () => {
  it("goes to one of their own", async () => {
    at.who = "guest";
    expect((await send(leave, { id: 1, method: "DELETE" })).body.nextAccountId).toBe(5);
    expect(memberships(1).map(({ user_id }) => user_id)).toEqual(["owner"]);
    expect(at.rpc).toEqual([]);
  });

  it("starts an empty one when it was their only one", async () => {
    at.who = "guest";
    row(5).deleted_at = ago(0);
    expect((await send(leave, { id: 1, method: "DELETE" })).body.nextAccountId).toBe(9);
    expect(at.rpc[0]).toEqual(["create_budget", expect.objectContaining({ p_owner: "guest", p_name: "My Budget" })]);
  });

  it("isn't for the owner, or for a budget they aren't in", async () => {
    expect((await send(leave, { id: 1, method: "DELETE" })).status).toBe(400);
    expect((await send(leave, { id: 5, method: "DELETE" })).status).toBe(404);
    expect(memberships(1)).toHaveLength(2);
  });
});
