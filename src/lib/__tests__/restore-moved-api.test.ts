import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), open: vi.fn(), restore: vi.fn(), budget: vi.fn(), rows: {} as Record<string, Record<string, unknown>[]> }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: mocks.budget, userHasAccountWriteAccess: vi.fn(), userHasOwnAccount: vi.fn() }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess: async () => null }));
vi.mock("@/lib/backup-storage", () => ({ openBackup: mocks.open }));
vi.mock("@/lib/backup-utils", async (original) => ({ ...(await original<object>()), importUserDataFromFile: mocks.restore }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => {
      let rows = mocks.rows[table] ?? [];
      const keep = (test: (row: Record<string, unknown>) => boolean) => { rows = rows.filter(test); return query; };
      const query = {
        select: () => query, order: () => query, returns: () => query,
        eq: (column: string, value: unknown) => keep((row) => row[column] === value),
        neq: (column: string, value: unknown) => keep((row) => row[column] !== value),
        is: (column: string, value: unknown) => keep((row) => (row[column] ?? null) === value),
        in: (column: string, values: unknown[]) => keep((row) => values.includes(row[column])),
        range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
        single: async () => ({ data: rows[0], error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
      };
      return query;
    },
  }),
}));
import { POST as check } from "@/app/api/backups/check/route";
import { POST as fromFile } from "@/app/api/backups/import/route";
import { GET as preview } from "@/app/api/backups/[id]/preview/route";
import { POST as restore } from "@/app/api/backups/[id]/restore/route";
import { backupFacts } from "../restore-check";
import type { UserBackupData } from "../backup-utils";

/** Made up. Rental checking and Repairs were in Personal when this was made, and moved to Rentals after it. */
const backup = {
  version: "2.4", created_at: "2026-10-01", account: { id: 1, name: "Personal" },
  accounts: [{ id: 5, name: "Rental checking" }, { id: 6, name: "Everyday checking" }], categories: [{ id: 7, name: "Repairs" }, { id: 8, name: "Groceries" }], credit_cards: [], merchant_groups: [],
  transactions: [{ id: 100, account_id: 5, credit_card_id: null }], transaction_splits: [],
} as unknown as UserBackupData;
const moved = (over: object = {}) => ({ accounts: [{ id: 5, name: "Rental checking" }], cards: [], loans: [], assets: [], envelopes: [{ id: 7, name: "Repairs" }], income: [], checks: [], ...over });
const at = { params: Promise.resolve({ id: "9" }) };
const send = (body?: unknown) => new Request("http://localhost/api", { method: "POST", body: body ? JSON.stringify(body) : undefined });
const read = async (response: Response) => ({ status: response.status, body: await response.json() });
const gone = [{ type: "accounts", id: 5, name: "Rental checking", budget: "Rentals" }, { type: "categories", id: 7, name: "Repairs", budget: "Rentals" }];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.auth.mockResolvedValue({ supabase: {}, user: { id: "me" } });
  mocks.budget.mockResolvedValue(1);
  mocks.open.mockResolvedValue(backup);
  mocks.rows = {
    budget_accounts: [{ id: 1, owner_id: "me", name: "Personal", account_users: [] }, { id: 2, owner_id: "me", name: "Rentals", account_users: [] }, { id: 3, owner_id: "partner", name: "Theirs", account_users: [] }],
    account_moves: [{ owner_id: "me", from_budget: 1, to_budget: 2, undone_at: null, picks: { transactions: [41] }, result: { moved: moved() } }],
    accounts: [{ id: 5, account_id: 2, name: "Rental checking" }, { id: 6, account_id: 1, name: "Everyday checking" }],
    categories: [{ id: 7, account_id: 2, name: "Repairs" }, { id: 8, account_id: 1, name: "Groceries" }],
    transactions: [{ id: 41, budget_account_id: 2 }],
  };
});

describe("restoring a backup from before accounts moved", () => {
  it("asks first, and leaves out what moved when that's the answer", async () => {
    const asked = await read(await restore(send(), at));
    expect([asked.status, asked.body.code, asked.body.check]).toEqual([409, "check", { elsewhere: gone, lost: [], other: null }]);
    expect((await read(await preview(send(), at))).body.check).toEqual(asked.body.check);
    expect(mocks.restore).not.toHaveBeenCalled();
    const answer = { seen: asked.body.seen, moved: "leave" };
    expect((await read(await restore(send({ answer }), at))).status).toBe(200);
    // The purchase with no account that moved by itself is left out as well.
    expect(mocks.restore).toHaveBeenCalledWith(backup, { selectedTypes: undefined, leaveOut: { records: gone, transactions: [41] } });
  });

  it("brings everything back only when they say so", async () => {
    const { seen } = (await read(await restore(send(), at))).body;
    expect((await read(await restore(send({ answer: { seen, moved: "bring" } }), at))).status).toBe(200);
    expect(mocks.restore).toHaveBeenCalledWith(backup, { selectedTypes: undefined, leaveOut: undefined });
  });

  it("takes no half answer, and none to an older question", async () => {
    const { seen } = (await read(await restore(send(), at))).body;
    for (const answer of [{ seen }, { moved: "leave" }, { seen: "accounts:5||", moved: "leave" }, { seen, moved: "whatever" }]) expect((await read(await restore(send({ answer }), at))).status).toBe(409);
    // Something else moved out while the window was open.
    mocks.rows.accounts[1].account_id = 2;
    expect((await read(await restore(send({ answer: { seen, moved: "leave" } }), at))).body.check.elsewhere).toHaveLength(3);
    expect(mocks.restore).not.toHaveBeenCalled();
  });

  it("only asks about the kinds that are being restored", async () => {
    const asked = await read(await restore(send({ selectedTypes: ["categories"] }), at));
    expect(asked.body.check.elsewhere).toEqual([gone[1]]);
    expect((await read(await restore(send({ selectedTypes: ["merchant_groups"] }), at))).status).not.toBe(409);
  });

  it("asks nothing when nothing moved, or once it was undone", async () => {
    mocks.rows.account_moves = [];
    mocks.rows.accounts[0].account_id = mocks.rows.categories[0].account_id = 1;
    expect((await read(await restore(send(), at))).status).toBe(200);
    mocks.rows.account_moves = [{ owner_id: "me", from_budget: 1, to_budget: 2, undone_at: "2026-10-03", picks: {}, result: { moved: moved() } }];
    expect((await read(await restore(send(), at))).status).toBe(200);
    expect(mocks.restore).toHaveBeenCalledTimes(2);
  });

  it("knows what moved by its name after the other budget was restored too", async () => {
    // A restore gives everything a new id.
    mocks.rows.accounts[0].id = 55;
    mocks.rows.categories[0].id = 77;
    expect((await read(await restore(send(), at))).body.check.elsewhere).toEqual(gone);
  });

  it("says what a restore would delete for good", async () => {
    mocks.rows.account_moves = [{ owner_id: "me", from_budget: 2, to_budget: 1, undone_at: null, picks: {}, result: { moved: moved({ accounts: [{ id: 60, name: "Elm savings" }], envelopes: [] }) } }];
    mocks.rows.accounts = [{ id: 5, account_id: 1, name: "Rental checking" }, { id: 6, account_id: 1, name: "Everyday checking" }, { id: 60, account_id: 1, name: "Elm savings" }];
    mocks.rows.categories[0].account_id = 1;
    const asked = await read(await restore(send(), at));
    expect([asked.status, asked.body.check]).toEqual([409, { elsewhere: [], lost: [{ type: "accounts", id: 60, name: "Elm savings" }], other: null }]);
    expect((await read(await restore(send({ answer: { seen: asked.body.seen } }), at))).status).toBe(200);
  });

  it("doesn't name a budget the person can't open", async () => {
    mocks.auth.mockResolvedValue({ supabase: {}, user: { id: "partner" } });
    expect((await read(await restore(send(), at))).body.check.elsewhere.map(({ budget }: { budget: string | null }) => budget)).toEqual([null, null]);
    mocks.rows.budget_accounts[1].account_users = [{ user_id: "partner", status: "active" }];
    expect((await read(await restore(send(), at))).body.check.elsewhere[0].budget).toBe("Rentals");
  });
});

describe("importing a backup file", () => {
  const file = (answer?: object) => {
    const form = new FormData();
    form.append("file", new File([JSON.stringify(backup)], "backup.json", { type: "application/json" }));
    if (answer) form.append("answer", JSON.stringify(answer));
    return new Request("http://localhost/api", { method: "POST", body: form });
  };

  it("asks the same things, and says the same thing before the file is sent", async () => {
    const asked = await read(await fromFile(file()));
    expect([asked.status, asked.body.check.elsewhere]).toEqual([409, gone]);
    expect((await read(await check(send(backupFacts(backup)) as never))).body).toEqual(asked.body.check);
    expect((await read(await fromFile(file({ seen: asked.body.seen, moved: "leave" })))).status).toBe(200);
    expect(mocks.restore.mock.calls[0][1].leaveOut.records).toEqual(gone);
  });

  it("says when the file is from another budget, and whether that one is still there", async () => {
    mocks.budget.mockResolvedValue(2);
    const asked = await read(await fromFile(file()));
    expect([asked.status, asked.body.check]).toEqual([409, { elsewhere: [], lost: [], other: { name: "Personal", stays: true } }]);
    expect((await read(await fromFile(file({ seen: asked.body.seen })))).status).toBe(200);
    // Bringing a budget back from its file after it's gone counts nothing twice.
    mocks.rows.budget_accounts.shift();
    expect((await read(await fromFile(file()))).body.check.other).toEqual({ name: "Personal", stays: false });
  });

  it("checks only what a backup looks like", async () => {
    expect((await read(await check(send({ records: "all" }) as never))).status).toBe(400);
    mocks.budget.mockResolvedValue(null);
    expect((await read(await check(send(backupFacts(backup)) as never))).status).toBe(400);
  });
});
