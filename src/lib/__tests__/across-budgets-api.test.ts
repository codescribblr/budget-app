import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), budgets: vi.fn(), open: vi.fn(), access: vi.fn(), guard: vi.fn(), banks: vi.fn(), moves: vi.fn(), server: vi.fn() }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: mocks.auth, parseIncomeStreamFromRow: (row: unknown) => row }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: mocks.open, getUserAccounts: mocks.budgets, userHasAccountAccess: mocks.access }));
vi.mock("@/lib/net-worth-api-guard", () => ({ requireRetirementPlanningNetWorthAccess: mocks.guard }));
vi.mock("@/lib/known-records", () => ({ withBanks: mocks.banks }));
vi.mock("@/lib/move-accounts", () => ({ pastMoves: mocks.moves }));
vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: mocks.server }));
import { GET as allWorth } from "@/app/api/net-worth/all/route";
import { POST as different } from "@/app/api/net-worth/different/route";
import { PUT as count } from "@/app/api/budget-accounts/counting/route";
import { GET as otherRecords } from "@/app/api/budget-accounts/other-records/route";
import { GET as forecast } from "@/app/api/forecast/budgets/route";

type Row = Record<string, unknown>;
/** A stand-in database. `fail` names a table, and maybe one budget, that can't be read. */
function database(tables: Record<string, Row[]>, fail?: { table: string; budget?: number }) {
  const saved: { table: string; row: Row }[] = [];
  const read: { table: string; budget: unknown }[] = [];
  const from = (table: string) => {
    let rows = tables[table] ?? [];
    let budget: unknown;
    const answer = () => {
      read.push({ table, budget });
      const broken = fail?.table === table && (fail.budget === undefined || fail.budget === budget);
      return broken ? { data: null, error: { message: "database failure" } } : { data: rows, error: null };
    };
    const query = {
      select: () => query,
      overrideTypes: () => query,
      order: () => query,
      is: (column: string, value: unknown) => {
        rows = rows.filter((row) => (row[column] ?? null) === value);
        return query;
      },
      eq: (column: string, value: unknown) => {
        if (column.endsWith("account_id")) budget = value;
        rows = rows.filter((row) => row[column] === value);
        return query;
      },
      in: (column: string, values: unknown[]) => {
        rows = rows.filter((row) => values.includes(row[column]));
        return query;
      },
      range: async (start: number, end: number) => {
        const { data, error } = answer();
        return { data: data?.slice(start, end + 1) ?? null, error };
      },
      maybeSingle: async () => {
        const { data, error } = answer();
        return { data: data?.[0] ?? null, error };
      },
      upsert: async (row: Row) => {
        saved.push({ table, row });
        return { error: fail?.table === table ? { message: "database failure" } : null };
      },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
    };
    return query;
  };
  mocks.auth.mockResolvedValue({ supabase: { from }, user: { id: "me" } });
  mocks.server.mockReturnValue({ from });
  return { saved, read };
}
const budget = (accountId: number, accountName: string, isOwner = true) => ({ accountId, accountName, isOwner, color: "green" });
const money = {
  accounts: [
    { id: 1, account_id: 1, name: "Everyday", balance: 1000, include_in_totals: true },
    { id: 2, account_id: 2, name: "Oak Street", balance: 500, include_in_totals: true },
    { id: 3, account_id: 3, name: "Club money", balance: 70, include_in_totals: true },
    { id: 4, account_id: 9, name: "Somebody else's", balance: 9999, include_in_totals: true },
  ],
  loans: [{ id: 1, account_id: 2, name: "Mortgage", balance: 200, include_in_net_worth: true }],
};
const all = async (details = false) => {
  const response = await allWorth(new NextRequest(`http://localhost/api/net-worth/all${details ? "?details=true" : ""}`));
  return { status: response.status, body: await response.json() };
};
const send = (body: unknown) => new NextRequest("http://localhost/api", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.guard.mockResolvedValue(null);
  mocks.open.mockResolvedValue(1);
  mocks.access.mockResolvedValue(true);
  mocks.banks.mockImplementation(async (records: unknown) => records);
  mocks.moves.mockResolvedValue([]);
  mocks.budgets.mockResolvedValue([budget(1, "Personal"), budget(2, "Rentals"), budget(3, "Club", false)]);
});

describe("adding up budgets", () => {
  it("counts the ones they own and leaves out shared ones, until they choose", async () => {
    database(money);
    const { body } = await all();
    expect(body.all.current.netWorth).toBe(1300);
    expect(body.budgets.map((one: Row) => [one.name, one.netWorth])).toEqual([["Personal", 1000], ["Rentals", 300]]);
    expect(body.budgetCount).toBe(3);
  });

  it("follows their own choices, and one switch doesn't move the other", async () => {
    const choices = [
      { user_id: "me", account_id: 2, net_worth: false, retirement: null },
      { user_id: "me", account_id: 3, net_worth: true, retirement: null },
      { user_id: "partner", account_id: 1, net_worth: false, retirement: false },
    ];
    database({ ...money, budget_counting: choices });
    expect((await all()).body.all.current.netWorth).toBe(1070);
    const planned = await (await forecast()).json();
    expect(planned.budgets.map((one: Row) => one.name)).toEqual(["Personal", "Rentals"]);
  });

  it("counts the only budget they have, even one that's shared or switched off", async () => {
    mocks.budgets.mockResolvedValue([budget(3, "Club", false)]);
    database({ ...money, budget_counting: [{ user_id: "me", account_id: 3, net_worth: false, retirement: false }] });
    expect((await all()).body.all.current.netWorth).toBe(70);
    expect((await (await forecast()).json()).budgets).toHaveLength(1);
  });

  it.each([false, true])("fails instead of showing a partial total (details: %s)", async (details) => {
    database(money, { table: "loans", budget: 2 });
    const { status, body } = await all(details);
    expect(status).toBe(500);
    expect(body).toEqual({ error: "Your net worth couldn’t load. Please try again." });
  });

  it("fails instead of guessing when the choices can't be read", async () => {
    database(money, { table: "budget_counting" });
    expect((await all()).status).toBe(500);
    expect((await forecast()).status).toBe(500);
  });

  it("fails the forecast when one budget can't be read", async () => {
    database(money, { table: "income_streams", budget: 2 });
    expect((await forecast()).status).toBe(500);
  });

  it("says what moved in or out of each budget, and only on the page with details", async () => {
    database(money);
    const side = (id: number, name: string, before: number, after: number) => ({ id, name, before: { netWorth: before }, after: { netWorth: after } });
    const kinds = { cards: [], loans: [], assets: [], envelopes: [], income: [], checks: [], goals: [] };
    mocks.moves.mockResolvedValue([{ id: "a", movedAt: "2026-12-01T15:00:00Z", undoneAt: null, result: { from: side(1, "Personal", 1500, 1000), to: side(2, "Rentals", -200, 300), moved: { ...kinds, accounts: [{ id: 2, name: "Oak Street", amount: 500 }] } } }]);
    const { body } = await all(true);
    expect(body.budgets.map((one: Row & { moves: Row[] }) => one.moves.map(({ amount, other }) => [amount, other]))).toEqual([[[-500, "Rentals"]], [[500, "Personal"]], []]);
    expect(mocks.moves).toHaveBeenCalledWith({ id: "me" });
    mocks.moves.mockClear();
    await all();
    expect(mocks.moves).not.toHaveBeenCalled();
  });

  it("only reads budgets they can open, and nothing at all without access to the report", async () => {
    const { read } = database(money);
    await all(true);
    expect(new Set(read.map((one) => one.budget))).toEqual(new Set([undefined, 1, 2, 3]));
    mocks.guard.mockImplementation(async () => new Response("Denied", { status: 403 }));
    const locked = database(money);
    const answers = [await allWorth(new NextRequest("http://localhost/api/net-worth/all")), await forecast()];
    expect(answers.map(({ status }) => status)).toEqual([403, 403]);
    expect(locked.read).toEqual([]);
  });
});

describe("accounts that may be in two budgets", () => {
  const twice = {
    accounts: [
      ...money.accounts,
      { id: 5, account_id: 1, name: "Oak street", balance: 500, include_in_totals: true },
      { id: 6, account_id: 3, name: "Everyday", balance: 1, include_in_totals: true },
    ],
  };

  it("points out a pair only when both count", async () => {
    database(twice);
    expect((await all(true)).body.lookalikes.map((pair: Row) => pair.key)).toEqual(["cash:2|cash:5"]);
    database({ ...twice, budget_counting: [{ user_id: "me", account_id: 2, net_worth: false }] });
    expect((await all(true)).body.lookalikes).toEqual([]);
  });

  it("stops after they say the two are different", async () => {
    database({ ...twice, user_profiles: [{ user_id: "me", different_accounts: ["cash:2|cash:5"] }] });
    expect((await all(true)).body.lookalikes).toEqual([]);
  });

  it("remembers that, keeps earlier answers, and refuses anything else", async () => {
    const { saved } = database({ user_profiles: [{ user_id: "me", different_accounts: ["loans:1|loans:2"] }] });
    expect((await different(send({ key: "cash:2|cash:5" }))).status).toBe(200);
    expect(saved[0].row).toMatchObject({ user_id: "me", different_accounts: ["loans:1|loans:2", "cash:2|cash:5"] });
    expect((await different(send({ key: "<b>" }))).status).toBe(400);
    expect(saved).toHaveLength(1);
  });

  it("gives a form the names in their other budgets, without balances", async () => {
    database(money);
    expect(await (await otherRecords()).json()).toEqual({
      records: [
        { kind: "cash", id: 2, name: "Oak Street", budget: { id: 2, name: "Rentals" } },
        { kind: "cash", id: 3, name: "Club money", budget: { id: 3, name: "Club" } },
        { kind: "loans", id: 1, name: "Mortgage", budget: { id: 2, name: "Rentals" } },
      ],
      away: [],
    });
  });

  it("says that one moved out of their sight, but not where it is or what it's called", async () => {
    mocks.budgets.mockResolvedValue([budget(1, "Personal", false)]);
    const went = (accounts: number[], cards: number[] = [], over: Row = {}) => ({ from_budget: 1, result: { moved: { accounts: accounts.map((id) => ({ id, name: "Oak Street" })), cards: cards.map((id) => ({ id, name: "Oak card" })) } }, ...over });
    const now = { ...money, accounts: money.accounts.map((account) => ({ ...account, type: "checking" })), credit_cards: [{ id: 7, account_id: 2, name: "Oak card" }] };
    const away = async (...account_moves: Row[]) => { database({ ...now, account_moves }); return (await otherRecords()).json(); };
    expect(await away(went([2], [7]))).toEqual({ records: [], away: [{ kind: "cash", type: "checking" }, { kind: "cards" }] });
    // It came back, by an undo or another move, or it was never in this budget.
    expect(await away(went([2], [], { undone_at: "2026-12-02" }), went([1]), went([3], [], { from_budget: 2 }))).toEqual({ records: [], away: [] });
    // They can open that budget, so they hear what's in it instead.
    mocks.budgets.mockResolvedValue([budget(1, "Personal"), budget(2, "Rentals")]);
    expect((await away(went([2], [7]))).away).toEqual([]);
  });
});

describe("choosing what counts", () => {
  it("saves only the switch they changed", async () => {
    const { saved } = database({});
    expect((await count(send({ accountId: 2, where: "retirement", counts: false }))).status).toBe(200);
    expect(saved).toEqual([{ table: "budget_counting", row: { user_id: "me", account_id: 2, retirement: false, updated_at: expect.any(String) } }]);
  });

  it("refuses a budget they can't open and a request that makes no sense", async () => {
    const { saved } = database({});
    mocks.access.mockResolvedValue(false);
    expect((await count(send({ accountId: 9, where: "netWorth", counts: true }))).status).toBe(403);
    mocks.access.mockResolvedValue(true);
    for (const body of [{ accountId: 1, where: "both", counts: true }, { accountId: 1, where: "netWorth", counts: "yes" }])
      expect((await count(send(body))).status).toBe(400);
    expect((await count(send({ accountId: "1", where: "netWorth", counts: true }))).status).toBe(403);
    expect(saved).toEqual([]);
  });

  it("says so when it can't save", async () => {
    database({}, { table: "budget_counting" });
    expect((await count(send({ accountId: 1, where: "netWorth", counts: true }))).status).toBe(500);
  });
});
