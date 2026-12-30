import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), open: vi.fn(), restore: vi.fn(), budget: vi.fn(), rows: {} as Record<string, Record<string, unknown>[]> }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: mocks.budget, userHasAccountWriteAccess: vi.fn(), userHasOwnAccount: vi.fn() }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess: async () => null, checkOwnerAccess: async () => null }));
vi.mock("@/lib/backup-storage", () => ({ openBackup: mocks.open }));
vi.mock("@/lib/restore-backup", async (original) => ({ ...(await original<object>()), restoreBackup: mocks.restore }));
vi.mock("@/lib/external-api/resource-routes", () => ({ externalApiIdRoute: (_: string, handler: (request: Request, context: object, id: number) => unknown) => (request: Request) => handler(request, { budgetAccountId: 1, createdBy: "me" }, 9) }));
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
import { POST as throughApi } from "@/app/api/v1/backups/[id]/restore/route";
import { contentsOf, planRestore, type BackupDataType } from "../backup-data-types";
import { backupFacts } from "../restore-check";
import { RestoreError } from "../restore-backup";
import type { UserBackupData } from "../backup-utils";

/** Made up. Rental checking and Repairs were in Personal when this was made, and moved to Rentals after it. */
const backup = {
  version: "2.4", created_at: "2026-10-01", account: { id: 1, name: "Personal" },
  accounts: [{ id: 5, name: "Rental checking" }, { id: 6, name: "Everyday checking" }], categories: [{ id: 7, name: "Repairs" }, { id: 8, name: "Groceries" }], credit_cards: [], merchant_groups: [],
  transactions: [{ id: 100, account_id: 5, credit_card_id: null }], transaction_splits: [],
} as unknown as UserBackupData;
const planFor = (...picked: BackupDataType[]) => planRestore(contentsOf(backup as never), picked.length ? picked : undefined);
const moved = (over: object = {}) => ({ accounts: [{ id: 5, name: "Rental checking" }], cards: [], loans: [], assets: [], envelopes: [{ id: 7, name: "Repairs" }], income: [], checks: [], ...over });
const at = { params: Promise.resolve({ id: "9" }) };
const send = (body?: unknown) => new Request("http://localhost/api", { method: "POST", body: body ? JSON.stringify(body) : undefined });
const read = async (response: Response) => ({ status: response.status, body: await response.json() });
/** A move out of Personal into Rentals, unless it says otherwise. */
const move = (over: object = {}) => ({ owner_id: "me", from_budget: 1, to_budget: 2, moved_at: "2026-10-05T03:00:00Z", undone_at: null, picks: {}, result: { moved: moved() }, ...over });
const gone = [{ type: "accounts", id: 5, name: "Rental checking", budget: "Rentals" }, { type: "categories", id: 7, name: "Repairs", budget: "Rentals" }];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.auth.mockResolvedValue({ supabase: {}, user: { id: "me" } });
  mocks.budget.mockResolvedValue(1);
  mocks.open.mockResolvedValue(backup);
  mocks.restore.mockResolvedValue(undefined);
  mocks.rows = {
    budget_accounts: [{ id: 1, owner_id: "me", name: "Personal", account_users: [] }, { id: 2, owner_id: "me", name: "Rentals", account_users: [] }, { id: 3, owner_id: "partner", name: "Theirs", account_users: [] }],
    account_moves: [move({ picks: { transactions: [41] } })],
    accounts: [{ id: 5, account_id: 2, name: "Rental checking" }, { id: 6, account_id: 1, name: "Everyday checking" }],
    categories: [{ id: 7, account_id: 2, name: "Repairs" }, { id: 8, account_id: 1, name: "Groceries" }],
    transactions: [{ id: 41, budget_account_id: 2 }],
    automatic_import_setups: [{ id: 51, account_id: 2, source_type: "email" }, { id: 52, account_id: 1, source_type: "email" }, { id: 53, account_id: 2, source_type: "manual" }],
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
    // The purchase with no account that moved by itself is left out as well, so is an address for statements, and net worth since the move stays.
    expect(mocks.restore).toHaveBeenCalledWith(1, "me", backup, { plan: planFor(), leaveOut: { records: gone, transactions: [41], sources: [51, 53] }, keepFrom: "2026-10-05" });
  });

  it("brings everything back only when they say so", async () => {
    const { seen } = (await read(await restore(send(), at))).body;
    expect((await read(await restore(send({ answer: { seen, moved: "bring" } }), at))).status).toBe(200);
    expect(mocks.restore).toHaveBeenCalledWith(1, "me", backup, { plan: planFor() });
  });

  it("says when bank connections start over and an address for statements comes back as a new one, without asking", async () => {
    mocks.rows.account_moves = [];
    mocks.rows.accounts[0].account_id = mocks.rows.categories[0].account_id = 1;
    mocks.rows.plaid_items = [{ account_id: 2, lifecycle: "active" }, { account_id: 1, lifecycle: "disconnected" }];
    const withAddress = (id: number) => mocks.open.mockResolvedValue({ ...backup, automatic_import_setups: [{ id, source_type: "email" }, { id: 99, source_type: "manual" }] });
    withAddress(52);
    const nothing = { elsewhere: [], lost: [], other: null };
    expect((await read(await preview(send(), at))).body.check).toEqual(nothing);
    mocks.rows.plaid_items.push({ account_id: 1, lifecycle: "paused" });
    withAddress(98);
    expect((await read(await preview(send(), at))).body.check).toEqual({ ...nothing, banks: true, newAddress: true });
    expect((await read(await restore(send(), at))).status).toBe(200);
    // This one moved, so whether it comes back is up to the answer about that.
    withAddress(51);
    expect((await read(await preview(send(), at))).body.check).toEqual({ ...nothing, banks: true });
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
    // What moved and isn't picked stays where it is, whatever they say about the rest.
    const answer = (moved: string) => restore(send({ selectedTypes: ["categories"], answer: { seen: asked.body.seen, moved } }), at);
    expect([(await answer("bring")).status, (await answer("leave")).status]).toEqual([200, 200]);
    expect(mocks.restore.mock.calls.map(([, , , options]) => options)).toEqual([
      { plan: planFor("categories"), leaveOut: { records: [gone[0]], transactions: [], sources: [] }, keepFrom: undefined },
      { plan: planFor("categories"), leaveOut: { records: gone, transactions: [41], sources: [51, 53] }, keepFrom: "2026-10-05" },
    ]);
    // With only the transactions picked there's nothing to ask, and the ones of an account that moved stay out.
    expect((await restore(send({ selectedTypes: ["transactions"] }), at)).status).toBe(200);
    expect(mocks.restore.mock.calls[2][3]).toMatchObject({ plan: { mode: "some", types: ["transactions"] }, leaveOut: { records: gone, transactions: [41] } });
  });

  it("refuses to restore nothing, or what a backup doesn't have, the same way everywhere", async () => {
    for (const selectedTypes of [[], ["passwords"], "accounts"]) {
      const form = new FormData();
      form.append("file", new File([JSON.stringify(backup)], "backup.json"));
      form.append("selectedTypes", JSON.stringify(selectedTypes));
      const answers = await Promise.all([restore(send({ selectedTypes }), at), fromFile(send({ backupData: backup, selectedTypes })), fromFile(new Request("http://localhost/api", { method: "POST", body: form }))].map(async (one) => read(await one)));
      expect(answers.map(({ status }) => status)).toEqual([400, 400, 400]);
      expect(new Set(answers.map(({ body }) => body.error)).size).toBe(1);
    }
    expect(mocks.restore).not.toHaveBeenCalled();
  });

  it("asks nothing when nothing moved, or once it was undone", async () => {
    mocks.rows.account_moves = [];
    mocks.rows.accounts[0].account_id = mocks.rows.categories[0].account_id = 1;
    expect((await read(await restore(send(), at))).status).toBe(200);
    mocks.rows.account_moves = [move({ undone_at: "2026-10-06" })];
    expect((await read(await restore(send(), at))).status).toBe(200);
    expect(mocks.restore).toHaveBeenCalledTimes(2);
  });

  it("knows what moved by its name when either budget got new ids since", async () => {
    // Rentals was restored after the move.
    mocks.rows.accounts[0].id = 55;
    mocks.rows.categories[0].id = 77;
    expect((await read(await restore(send(), at))).body.check.elsewhere).toEqual(gone);
    // Personal was, before it. This backup is from before both, so it has none of the ids there are now.
    mocks.rows.account_moves = [move({ result: { moved: moved({ accounts: [{ id: 55, name: "Rental checking" }], envelopes: [{ id: 77, name: "Repairs" }] }) } })];
    mocks.rows.accounts[1].id = 66;
    // An envelope with the same name stays behind, archived, for old purchases.
    mocks.rows.categories.push({ id: 90, account_id: 1, name: "Repairs", is_archived: true });
    expect((await read(await restore(send(), at))).body.check.elsewhere).toEqual(gone);
    // One that moved before this backup was made is another one with the same name.
    mocks.rows.account_moves[0].moved_at = "2026-09-01T00:00:00Z";
    expect((await read(await restore(send(), at))).status).toBe(200);
  });

  it("knows where something went that moved on, or whose budget was deleted", async () => {
    mocks.rows.budget_accounts.push({ id: 4, owner_id: "me", name: "Cabin", deleted_at: "2026-10-09", account_users: [] });
    mocks.rows.accounts[0].account_id = 4;
    const asked = await read(await restore(send(), at));
    expect(asked.body.check.elsewhere).toEqual([{ ...gone[0], budget: "Cabin (deleted)", deleted: true }, gone[1]]);
    // When all of it is in deleted budgets, they're told something else, so an answer from before that doesn't count.
    mocks.rows.budget_accounts[1].deleted_at = "2026-10-09";
    const again = await read(await restore(send({ answer: { seen: asked.body.seen, moved: "leave" } }), at));
    expect([again.status, again.body.check.elsewhere.map(({ deleted }: { deleted?: boolean }) => deleted)]).toEqual([409, [true, true]]);
    expect((await read(await restore(send({ answer: { seen: again.body.seen, moved: "bring" } }), at))).status).toBe(200);
    mocks.rows.budget_accounts[1].deleted_at = null;
    // Gone for good, nothing has it anymore.
    mocks.rows.accounts.shift();
    expect((await read(await restore(send(), at))).body.check.elsewhere).toEqual([gone[1]]);
  });

  it("says what a restore would delete for good", async () => {
    mocks.rows.account_moves = [move({ from_budget: 2, to_budget: 1, result: { moved: moved({ accounts: [{ id: 60, name: "Elm savings" }], envelopes: [] }) } })];
    mocks.rows.accounts = [{ id: 5, account_id: 1, name: "Rental checking" }, { id: 6, account_id: 1, name: "Everyday checking" }, { id: 60, account_id: 1, name: "Elm savings" }];
    mocks.rows.categories[0].account_id = 1;
    const asked = await read(await restore(send(), at));
    expect([asked.status, asked.body.check]).toEqual([409, { elsewhere: [], lost: [{ type: "accounts", id: 60, name: "Elm savings" }], other: null }]);
    expect((await read(await restore(send({ answer: { seen: asked.body.seen } }), at))).status).toBe(200);
    // Having the same name as something in the backup doesn't make it that one.
    mocks.rows.account_moves[0].result = { moved: moved({ accounts: [{ id: 60, name: "Everyday checking" }], envelopes: [] }) };
    mocks.rows.accounts[2].name = "Everyday checking";
    expect((await read(await restore(send(), at))).body.check.lost).toEqual([{ type: "accounts", id: 60, name: "Everyday checking" }]);
    // Unless the one in the backup has an id nothing has now. Then a restore since gave it this one.
    mocks.rows.accounts.splice(1, 1);
    expect((await read(await restore(send(), at))).status).toBe(200);
  });

  it("doesn't name a budget the person can't open", async () => {
    mocks.auth.mockResolvedValue({ supabase: {}, user: { id: "partner" } });
    expect((await read(await restore(send(), at))).body.check.elsewhere.map(({ budget }: { budget: string | null }) => budget)).toEqual([null, null]);
    // Nor what's in it, when it didn't come from here.
    const guess = { ...backupFacts(backup), records: [{ type: "accounts", id: 5, name: "Is this one of yours?" }] };
    mocks.rows.account_moves = [move({ from_budget: 4 })];
    expect((await read(await check(send(guess) as never))).body.elsewhere).toEqual([]);
    mocks.rows.budget_accounts[1].account_users = [{ user_id: "partner", status: "active" }];
    expect((await read(await restore(send(), at))).body.check.elsewhere[0].budget).toBe("Rentals");
  });

  it("doesn't name it to an API key either, and takes its answer the same way", async () => {
    const api = (body?: object) => throughApi(new Request("http://localhost/api", { method: "POST", headers: { "x-confirm-action": "restore-backup" }, body: body && JSON.stringify(body) }) as never, at as never) as Promise<Response>;
    const asked = await read(await api());
    expect([asked.status, asked.body.check.elsewhere.map(({ name, budget }: { name: string; budget: string | null }) => [name, budget])]).toEqual([409, [["Rental checking", null], ["Repairs", null]]]);
    expect((await read(await api({ answer: { seen: asked.body.seen, moved: "leave" } }))).status).toBe(200);
    expect(mocks.restore.mock.calls[0]).toEqual([1, "me", backup, expect.objectContaining({ leaveOut: { records: expect.any(Array), transactions: [41], sources: [51, 53] } })]);
    mocks.restore.mockRejectedValue(new RestoreError("Busy right now.", 409));
    expect(await read(await api({ answer: { seen: asked.body.seen, moved: "leave" } }))).toEqual({ status: 409, body: { error: { code: "restore_failed", message: "Busy right now." } } });
  });

  it("passes on what went wrong", async () => {
    mocks.rows.account_moves = [];
    mocks.rows.accounts[0].account_id = mocks.rows.categories[0].account_id = 1;
    mocks.restore.mockRejectedValue(new RestoreError("Nothing changed.", 409));
    expect(await read(await restore(send(), at))).toEqual({ status: 409, body: { error: "Nothing changed." } });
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
    expect(mocks.restore.mock.calls[0][3].leaveOut.records).toEqual(gone);
  });

  it("says when the file is from another budget, and whether that one is still there", async () => {
    mocks.budget.mockResolvedValue(2);
    const asked = await read(await fromFile(file()));
    expect([asked.status, asked.body.check]).toEqual([409, { elsewhere: [], lost: [], other: { name: "Personal", stays: true } }]);
    expect((await read(await fromFile(file({ seen: asked.body.seen })))).status).toBe(200);
    // Bringing a budget back from its file after it's gone counts nothing twice.
    mocks.rows.budget_accounts[0].deleted_at = "2026-10-09";
    expect((await read(await fromFile(file()))).body.check.other).toEqual({ name: "Personal", stays: false });
  });

  it("knows what's still in a third budget when the file is from one that's gone", async () => {
    mocks.rows.budget_accounts[0] = { id: 4, owner_id: "me", name: "Personal 2", account_users: [] };
    mocks.budget.mockResolvedValue(4);
    // The moves out of a budget go when it does, but not what moved.
    mocks.rows.account_moves = [];
    mocks.rows.accounts.pop();
    mocks.rows.categories.pop();
    const asked = await read(await fromFile(file()));
    expect(asked.body.check).toEqual({ elsewhere: gone, lost: [], other: { name: "Personal", stays: false } });
    expect((await read(await fromFile(file({ seen: asked.body.seen, moved: "leave" })))).status).toBe(200);
    expect(mocks.restore.mock.calls[0]).toEqual([4, "me", backup, { plan: planFor(), leaveOut: { records: gone, transactions: [], sources: [51, 53] }, keepFrom: undefined }]);
  });

  it("checks only what a backup looks like", async () => {
    expect((await read(await check(send({ records: "all" }) as never))).status).toBe(400);
    mocks.budget.mockResolvedValue(null);
    expect((await read(await check(send(backupFacts(backup)) as never))).status).toBe(400);
  });
});
