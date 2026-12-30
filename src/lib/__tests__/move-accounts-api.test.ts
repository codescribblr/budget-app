import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn(), save: vi.fn(), remove: vi.fn(), rows: {} as Record<string, Record<string, unknown>[]>, counting: vi.fn() }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/backup-storage", () => ({ saveBackup: mocks.save, deleteBackup: mocks.remove }));
vi.mock("@/lib/backup-utils", () => ({ exportAccountDataForAccount: async (budget: number) => ({ budget }) }));
vi.mock("@/lib/what-counts", () => ({ budgetsWithCounting: mocks.counting }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    rpc: mocks.rpc,
    auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.test` } } }) } },
    from: (table: string) => {
      let rows = mocks.rows[table] ?? [];
      const query = {
        select: () => query, order: () => query, limit: () => query,
        eq: (column: string, value: unknown) => { rows = rows.filter((row) => row[column] === value); return query; },
        neq: (column: string, value: unknown) => { rows = rows.filter((row) => row[column] !== value); return query; },
        is: (column: string, value: unknown) => { rows = rows.filter((row) => (row[column] ?? null) === value); return query; },
        not: (column: string, _is: string, value: unknown) => { rows = rows.filter((row) => (row[column] ?? null) !== value); return query; },
        overrideTypes: () => query,
        in: (column: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[column])); return query; },
        maybeSingle: () => { const [row = null] = rows; return { overrideTypes: () => query.maybeSingle(), then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: row, error: null }).then(resolve) }; },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, count: rows.length, error: null }).then(resolve),
      };
      return query;
    },
  }),
}));
import { GET as options, POST as move } from "@/app/api/budget-accounts/move/route";
import { POST as preview } from "@/app/api/budget-accounts/move/preview/route";
import { GET as list } from "@/app/api/budget-accounts/moves/route";
import { GET as one } from "@/app/api/budget-accounts/moves/[id]/route";
import { GET as canUndo, POST as undo } from "@/app/api/budget-accounts/moves/[id]/undo/route";

const id = "0b0e1c2d-1111-4222-8333-444455556666";
const send = (body: unknown) => new NextRequest("http://localhost/api", { method: "POST", body: JSON.stringify(body) });
const at = (which = id) => ({ params: Promise.resolve({ id: which }) });
const asked = { id, from: 1, to: 2, picks: { accounts: [5] }, check: "seen" };
const moved = { accounts: [{ id: 5, name: "Rental checking" }], cards: [], loans: [{ id: 6, name: "Mortgage" }], assets: [], envelopes: [{ id: 7, name: "Repairs" }], income: [], checks: [] };
const mine = (name: string) => ({ name, owner_id: "me", deleted_at: null });
const saved = (over: Record<string, unknown> = {}) => ({
  id, owner_id: "me", moved_at: "2026-12-01T15:00:00Z", undone_at: null, from_budget: 1, to_budget: 2, picks: { transactions: [], accounts: [5] }, from: mine("Personal"), to: mine("Rentals"),
  ...over, result: { from: { id: 1, name: "Personal" }, to: { id: 2, name: "Rentals" }, moved, transactions: 3, already: 0, banks: [], sameNames: [], ...over.result as object },
});
const read = async (response: Response) => ({ status: response.status, body: await response.json() });
/** What the database answers to each command. A function runs first, the way a real move is saved. */
const answers = (given: Record<string, unknown>) => mocks.rpc.mockImplementation(async (name: string) => {
  const answer = given[name];
  return answer instanceof Error ? { data: null, error: answer } : { data: typeof answer === "function" ? answer() : answer, error: null };
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  mocks.auth.mockResolvedValue({ user: { id: "me" } });
  mocks.counting.mockResolvedValue([{ accountId: 1, netWorth: true, retirement: true }, { accountId: 2, netWorth: false, retirement: true }]);
  mocks.save.mockImplementation(async (_db: unknown, budget: number) => ({ id: budget * 10 }));
  mocks.remove.mockResolvedValue(true);
  mocks.rows = {
    budget_accounts: [{ id: 1, owner_id: "me" }, { id: 2, owner_id: "me" }, { id: 3, owner_id: "partner" }, { id: 4, owner_id: "me", deleted_at: "2026-12-01" }],
    account_moves: [], account_users: [], api_keys: [],
  };
});

describe("moving accounts", () => {
  const moves = () => { mocks.rows.account_moves = [saved()]; return { transactions: 3 }; };

  it("backs up both budgets first, then moves what was checked", async () => {
    answers({ move_accounts: moves });
    const { status, body } = await read(await move(send(asked)));
    expect([status, body.id, body.undoneAt]).toEqual([200, id, null]);
    expect(mocks.save.mock.calls.map(([, budget, person, data]) => [budget, person, data])).toEqual([[1, "me", { budget: 1 }], [2, "me", { budget: 2 }]]);
    expect(mocks.rpc).toHaveBeenCalledWith("move_accounts", {
      p_owner: "me", p_id: id, p_from: 1, p_to: 2, p_check: "seen", p_from_backup: 10, p_to_backup: 20,
      p_picks: { accounts: [5], cards: [], loans: [], assets: [], envelopes: [], income: [], checks: [], transactions: [] },
    });
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("answers with the move that's done when it's asked twice, and backs up nothing again", async () => {
    moves();
    expect((await read(await move(send(asked)))).body.id).toBe(id);
    expect([mocks.save, mocks.rpc].map((mock) => mock.mock.calls.length)).toEqual([0, 0]);
  });

  it.each([{ picks: { accounts: [6] } }, { to: 5 }, { from: 5 }])("never says other picks moved because the id did: %o", async (over) => {
    mocks.rows.budget_accounts.push({ id: 5, owner_id: "me" });
    moves();
    const { status, body } = await read(await move(send({ ...asked, ...over })));
    expect([status, body.code]).toEqual([409, "another"]);
    expect([mocks.save, mocks.rpc].map((mock) => mock.mock.calls.length)).toEqual([0, 0]);
  });

  it.each([
    ["a shared budget", { to: 3 }], ["a deleted budget", { to: 4 }], ["the same budget", { to: 1 }], ["a budget that isn't there", { from: 99 }],
  ])("doesn't read a thing for %s", async (_what, over) => {
    const { status, body } = await read(await move(send({ ...asked, ...over })));
    expect([status, body.code]).toEqual([403, "budget"]);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([["nothing", 400], ["gone", 409], ["waiting", 409], ["busy", 409], ["changed", 409], ["unsafe", 409]] as const)("says why it stopped (%s), and drops the backups", async (problem, status) => {
    answers({ move_accounts: { problem, waiting: problem === "waiting" ? [{ name: "Checking", count: 2 }] : undefined } });
    const answer = await read(await move(send(asked)));
    expect([answer.status, answer.body.code, answer.body.waiting?.length ?? 0]).toEqual([status, problem, problem === "waiting" ? 1 : 0]);
    expect(answer.body.error).toMatch(/\w/);
    expect(mocks.remove.mock.calls.map(([, budget, backup]) => [budget, backup])).toEqual([[1, 10], [2, 20]]);
  });

  it("moves nothing when a budget can't be backed up, and drops the other backup", async () => {
    mocks.save.mockImplementation(async (_db: unknown, budget: number) => { if (budget === 2) throw new Error("storage is down"); return { id: 10 }; });
    const { status, body } = await read(await move(send(asked)));
    expect([status, body.code]).toEqual([500, "backup"]);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.remove.mock.calls.map(([, budget, backup]) => [budget, backup])).toEqual([[1, 10]]);
  });

  it("looks at what's saved when the answer gets lost", async () => {
    mocks.rpc.mockImplementation(async () => { moves(); return { data: null, error: new Error("connection lost") }; });
    expect((await read(await move(send(asked)))).status).toBe(200);
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("keeps the backups when nobody can tell yet whether it moved", async () => {
    answers({ move_accounts: Object.assign(new Error("fetch failed"), { code: "" }) });
    expect(await read(await move(send(asked)))).toEqual({ status: 500, body: { error: "We couldn’t move these. Please try again." } });
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("drops the backups when the database says nothing moved", async () => {
    answers({ move_accounts: Object.assign(new Error("null value"), { code: "23502" }) });
    const { status, body } = await read(await move(send(asked)));
    expect([status, body.code]).toEqual([500, "failed"]);
    expect(mocks.remove).toHaveBeenCalledTimes(2);
  });

  it.each([{ id: "1" }, { check: undefined }, { from: "1" }, { picks: { accounts: ["5"] } }, { picks: null }])("turns down a request with something missing: %o", async (over) => {
    expect((await read(await move(send({ ...asked, ...over })))).status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("needs a sign-in everywhere", async () => {
    mocks.auth.mockRejectedValue(new Error("Unauthorized"));
    const calls = [options(new NextRequest("http://localhost/api?from=1")), move(send(asked)), preview(send(asked)), list(), one(new NextRequest("http://localhost/api"), at()), canUndo(new NextRequest("http://localhost/api"), at()), undo(send({}), at())];
    expect((await Promise.all(calls)).map(({ status }) => status)).toEqual(calls.map(() => 401));
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("before a move", () => {
  it("asks for one budget's own records", async () => {
    answers({ account_move_options: { accounts: [] } });
    expect((await read(await options(new NextRequest("http://localhost/api?from=1")))).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("account_move_options", { p_owner: "me", p_from: 1 });
    answers({ account_move_options: { problem: "budget" } });
    expect((await read(await options(new NextRequest("http://localhost/api?from=all")))).status).toBe(403);
    expect(mocks.rpc).toHaveBeenLastCalledWith("account_move_options", { p_owner: "me", p_from: 0 });
  });

  it("adds what the person's own settings change", async () => {
    answers({ preview_account_move: { transactions: 3 } });
    mocks.rows.account_users = [["me", 1], ["me", 2], ["pat", 1], ["sam", 2]].map(([user_id, account_id]) => ({ user_id, account_id, status: "active" })).concat({ user_id: "gone", account_id: 1, status: "removed" });
    const key = (over: object) => ({ created_by: "me", budget_account_id: 1, revoked_at: null, expires_at: null, extra: [], ...over });
    // One that expired, and one that can use both.
    mocks.rows.api_keys = [key({ expires_at: "2020-01-01" }), key({ extra: [{ budget_account_id: 2 }] })];
    const { body } = await read(await preview(send(asked)));
    expect(body.notes).toEqual({ loseSight: ["pat@example.test"], gainSight: ["sam@example.test"], counts: { from: { netWorth: true, retirement: true }, to: { netWorth: false, retirement: true } }, keys: false, values: [] });
    mocks.rows.api_keys.push(key({ budget_account_id: 3, extra: [{ budget_account_id: 1 }] }));
    expect((await read(await preview(send(asked)))).body.notes.keys).toBe(true);
  });

  it("says which properties stop getting their value by themselves", async () => {
    answers({ preview_account_move: { transactions: 3 } });
    const values = async () => (await read(await preview(send({ ...asked, picks: { assets: [8, 9] } })))).body.notes.values;
    const key = (account_id: number, over = {}) => ({ account_id, integration_type: "rentcast", is_enabled: true, encrypted_api_key: "sealed", ...over });
    mocks.rows.non_cash_assets = [{ id: 8, account_id: 1, name: "Oak Street", rentcast_enabled: true }, { id: 9, account_id: 1, name: "Boat", rentcast_enabled: false }, { id: 10, account_id: 1, name: "Elm Street", rentcast_enabled: true }];
    mocks.rows.integration_settings = [];
    expect(await values()).toEqual([]);
    mocks.rows.integration_settings = [key(1), key(2, { is_enabled: false })];
    expect(await values()).toEqual(["Oak Street"]);
    mocks.rows.integration_settings = [key(1), key(2)];
    expect(await values()).toEqual([]);
  });

  it("reads nobody's settings when it can't move", async () => {
    answers({ preview_account_move: { problem: "budget" } });
    expect((await read(await preview(send(asked)))).status).toBe(403);
    expect(mocks.counting).not.toHaveBeenCalled();
  });
});

describe("after a move", () => {
  it("shows a person their own moves only", async () => {
    mocks.rows.account_moves = [saved(), saved({ id: "0b0e1c2d-1111-4222-8333-444455557777", owner_id: "partner" })];
    expect((await read(await list())).body).toHaveLength(1);
    expect((await read(await one(new NextRequest("http://localhost/api"), at("0b0e1c2d-1111-4222-8333-444455557777")))).status).toBe(404);
    expect((await read(await undo(send({}), at("0b0e1c2d-1111-4222-8333-444455557777")))).status).toBe(404);
    expect((await read(await undo(send({}), at("nonsense")))).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  const look = async () => (await read(await one(new NextRequest("http://localhost/api"), at()))).body;
  it("calls both budgets what they're called now, and says when one is gone", async () => {
    mocks.rows.account_moves = [saved({ to: mine("Cabins") })];
    const { result, gone } = await look();
    expect([result.from.name, result.to.name, gone]).toEqual(["Personal", "Cabins", []]);
    for (const to of [{ ...mine("Cabins"), deleted_at: "2026-12-02" }, { ...mine("Cabins"), owner_id: "partner" }, null]) {
      mocks.rows.account_moves = [saved({ to })];
      expect(await look()).toMatchObject({ gone: ["to"], next: null, result: { to: { name: to ? "Cabins" : "Rentals" } } });
    }
  });

  it("says what's left to do, without what's done by now", async () => {
    const bank = (account_id: number, institution: string, ...targets: [string, number | null][]) => ({ account_id, institution, lifecycle: "active", mappings: targets.map(([kind, target]) => ({ kind, target })) });
    const result = {
      moved: { ...moved, accounts: [{ id: 5, name: "Rental checking" }, { id: 6, name: "Rental savings" }], cards: [{ id: 5, name: "Rental card" }] }, already: 2, sameNames: ["Repairs", "Taxes"],
      banks: [{ name: "First Example Bank", accounts: ["Rental checking", "Rental card"], left: 0 }, { name: "Second Example Bank", accounts: ["Rental savings"], left: 1 }],
    };
    mocks.rows.account_moves = [saved({ result })];
    mocks.rows.accounts = [{ id: 5, account_id: 2, name: "Oak checking" }, { id: 6, account_id: 2, name: "Rental savings" }];
    mocks.rows.credit_cards = [{ id: 5, account_id: 2, name: "Rental card" }];
    mocks.rows.categories = ["Repairs", " repairs", "Taxes"].map((name) => ({ account_id: 2, name, is_archived: false })).concat({ account_id: 2, name: "Taxes", is_archived: true });
    mocks.rows.plaid_items = [bank(1, "First Example Bank", ["checking", null], ["credit_card", null]), bank(1, "Second Example Bank", ["savings", null], ["checking", 1]), bank(1, "Third Example Bank", ["checking", null])];
    const next = async () => (await look()).next;
    // By the names they have now.
    expect(await next()).toEqual({
      banks: [{ name: "First Example Bank", accounts: ["Oak checking", "Rental card"] }, { name: "Second Example Bank", accounts: ["Rental savings"] }],
      unused: ["First Example Bank"], already: 2, sameNames: ["Repairs"], values: [],
    });
    // A card and an account can have the same number.
    mocks.rows.plaid_items = [bank(2, "First Example Bank", ["checking", 5]), { ...bank(2, "Second Example Bank", ["savings", 6]), lifecycle: "disconnected" }];
    expect(await next()).toMatchObject({ banks: [{ name: "First Example Bank", accounts: ["Rental card"] }, { name: "Second Example Bank" }], unused: [] });
    // One that's deleted or moved on doesn't need its bank here.
    mocks.rows.accounts = [];
    mocks.rows.credit_cards = [];
    mocks.rows.categories = [];
    expect(await next()).toMatchObject({ banks: [], sameNames: [] });
    mocks.rows.account_moves = [saved({ result, undone_at: "2026-12-02" })];
    expect(await next()).toBeNull();
  });

  it("says whether it can be undone, and why not, without touching it", async () => {
    mocks.rows.account_moves = [saved()];
    answers({ undo_account_move: { undone: true } });
    expect((await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body).toEqual({ reasons: [], later: false, twice: [], short: [] });
    expect(mocks.rpc).toHaveBeenCalledWith("undo_account_move", { p_owner: "me", p_id: id, p_try: true });
    answers({ undo_account_move: { problem: "edited", edited: { transactions: { changed: { count: 2, names: [] } } } } });
    expect((await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body).toEqual({ reasons: ["2 transactions that moved were changed since."], later: false, twice: [], short: [] });
    // These pass, or can be put right.
    for (const problem of [{ problem: "busy" }, { problem: "later" }, Object.assign(new Error("deadlock"), { code: "40P01" })]) {
      answers({ undo_account_move: problem });
      expect((await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body.later).toBe(true);
    }
  });

  it("says when the old budget has some of it again", async () => {
    mocks.rows.account_moves = [saved()];
    mocks.rows.accounts = [{ account_id: 1, name: "Rental checking" }, { account_id: 1, name: "Checking" }];
    mocks.rows.loans = [{ account_id: 2, name: "Mortgage" }];
    // The archived one is what the move left there for old purchases.
    mocks.rows.categories = [{ account_id: 1, name: "Repairs", is_archived: true }];
    answers({ undo_account_move: { undone: true } });
    const ask = async () => (await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body;
    expect(await ask()).toEqual({ reasons: [], later: false, twice: ["Rental checking"], short: [] });
    mocks.rows.categories.push({ account_id: 1, name: "Repairs", is_archived: false });
    expect((await ask()).twice).toEqual(["Rental checking", "Repairs"]);
    // Once it can't be undone, or already was, there's nothing to warn about.
    answers({ undo_account_move: { problem: "busy" } });
    expect((await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body.twice).toEqual([]);
  });

  it("says when an envelope would hold money that goes back", async () => {
    const before = { available: 0 };
    mocks.rows.account_moves = [saved({ result: { from: { id: 1, name: "Personal", before }, to: { id: 2, name: "Rentals", before } } })];
    const short = async (from: [number, number], to: [number, number]) => {
      const [a, b] = [from, to].map(([before, after]) => ({ before, after }));
      answers({ undo_account_move: { undone: true, available: { from: a, to: b } } });
      return (await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body.short;
    };
    expect(await short([100, 100], [0, 0])).toEqual([]);
    expect(await short([100, 100], [300, -200])).toEqual([{ name: "Rentals", by: 200 }]);
    // It was already short, and the undo makes that no worse.
    expect(await short([-50, -50], [-80, -20])).toEqual([]);
  });

  it("doesn't call what came back a second one when the undo finishes while it looks", async () => {
    mocks.rows.account_moves = [saved()];
    answers({ undo_account_move: () => {
      mocks.rows.account_moves = [saved({ undone_at: "2026-12-02T00:00:00Z" })];
      mocks.rows.accounts = [{ account_id: 1, name: "Rental checking" }];
      return { undone: true };
    } });
    const { body } = await read(await canUndo(new NextRequest("http://localhost/api"), at()));
    expect(body).toMatchObject({ reasons: [], twice: [], undone: { id, undoneAt: "2026-12-02T00:00:00Z", next: null } });
  });

  it("undoes it, or says why not", async () => {
    mocks.rows.account_moves = [saved()];
    answers({ undo_account_move: { problem: "edited", edited: { transactions: { deleted: { count: 1, names: [] } } } } });
    const no = await read(await undo(send({}), at()));
    expect([no.status, no.body.error]).toEqual([409, "This move can’t be undone. 1 transaction that moved was deleted since."]);
    // The database said no, so nothing went back. Without a code, nobody can tell.
    answers({ undo_account_move: Object.assign(new Error("null value"), { code: "23502" }) });
    expect(await read(await undo(send({}), at()))).toMatchObject({ status: 409, body: { code: "failed", error: "This move can’t be undone right now. Something went wrong, and nothing changed. Please try again." } });
    answers({ undo_account_move: Object.assign(new Error("fetch failed"), { code: "" }) });
    const lost = await read(await undo(send({}), at()));
    expect([lost.status, lost.body.code]).toEqual([500, undefined]);
    answers({ undo_account_move: () => { mocks.rows.account_moves = [saved({ undone_at: "2026-12-02T00:00:00Z" })]; return { undone: true }; } });
    expect((await read(await undo(send({}), at()))).body).toMatchObject({ undoneAt: "2026-12-02T00:00:00Z", next: null });
    // Asking again changes nothing.
    mocks.rpc.mockClear();
    expect((await read(await undo(send({}), at()))).status).toBe(200);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
