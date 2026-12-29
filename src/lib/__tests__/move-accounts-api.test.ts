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
        is: (column: string, value: unknown) => { rows = rows.filter((row) => (row[column] ?? null) === value); return query; },
        in: (column: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[column])); return query; },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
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
const saved = (over = {}) => ({ id, owner_id: "me", moved_at: "2026-12-01T15:00:00Z", undone_at: null, result: { from: { id: 1, name: "Personal" }, to: { id: 2, name: "Rentals" }, moved, transactions: 3 }, ...over });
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
    expect((await read(await move(send(asked)))).status).toBe(500);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.remove.mock.calls.map(([, budget, backup]) => [budget, backup])).toEqual([[1, 10]]);
  });

  it("looks at what's saved when the answer gets lost", async () => {
    mocks.rpc.mockImplementation(async () => { moves(); return { data: null, error: new Error("connection lost") }; });
    expect((await read(await move(send(asked)))).status).toBe(200);
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("drops the backups when the answer is lost and nothing moved", async () => {
    answers({ move_accounts: new Error("connection lost") });
    expect(await read(await move(send(asked)))).toEqual({ status: 500, body: { error: "We couldn’t move these. Please try again." } });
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
    mocks.rows.api_keys = [{ budget_account_id: 1, revoked_at: null, expires_at: "2020-01-01" }];
    const { body } = await read(await preview(send(asked)));
    expect(body.notes).toEqual({ loseSight: ["pat@example.test"], gainSight: ["sam@example.test"], counts: { from: { netWorth: true, retirement: true }, to: { netWorth: false, retirement: true } }, keys: false });
    mocks.rows.api_keys.push({ budget_account_id: 1, revoked_at: null, expires_at: null });
    expect((await read(await preview(send(asked)))).body.notes.keys).toBe(true);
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

  it("says whether it can be undone, and why not, without touching it", async () => {
    mocks.rows.account_moves = [saved()];
    answers({ undo_account_move: { undone: true } });
    expect((await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body).toEqual({ reasons: [], later: false, twice: [] });
    expect(mocks.rpc).toHaveBeenCalledWith("undo_account_move", { p_owner: "me", p_id: id, p_try: true });
    answers({ undo_account_move: { problem: "edited", edited: { transactions: { count: 2, names: [] } } } });
    expect((await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body).toEqual({ reasons: ["2 transactions that moved were edited or deleted since."], later: false, twice: [] });
    answers({ undo_account_move: { problem: "busy" } });
    expect((await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body.later).toBe(true);
  });

  it("says when the old budget has some of it again", async () => {
    mocks.rows.account_moves = [saved()];
    mocks.rows.accounts = [{ account_id: 1, name: "Rental checking" }, { account_id: 1, name: "Checking" }];
    mocks.rows.loans = [{ account_id: 2, name: "Mortgage" }];
    answers({ undo_account_move: { undone: true } });
    expect((await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body).toEqual({ reasons: [], later: false, twice: ["Rental checking"] });
    // Once it can't be undone, or already was, there's nothing to warn about.
    answers({ undo_account_move: { problem: "busy" } });
    expect((await read(await canUndo(new NextRequest("http://localhost/api"), at()))).body.twice).toEqual([]);
  });

  it("undoes it, or says why not", async () => {
    mocks.rows.account_moves = [saved()];
    answers({ undo_account_move: { problem: "edited", edited: { transactions: { count: 1, names: [] } } } });
    const no = await read(await undo(send({}), at()));
    expect([no.status, no.body.error]).toEqual([409, "This move can’t be undone. 1 transaction that moved was edited or deleted since."]);
    answers({ undo_account_move: () => { mocks.rows.account_moves = [saved({ undone_at: "2026-12-02T00:00:00Z" })]; return { undone: true }; } });
    expect((await read(await undo(send({}), at()))).body.undoneAt).toBe("2026-12-02T00:00:00Z");
    // Asking again changes nothing.
    mocks.rpc.mockClear();
    expect((await read(await undo(send({}), at()))).status).toBe(200);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
