import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ parts: [] as { kind: string; part: number; rows: Record<string, unknown>[]; budget_account_id: number; restore_id: string }[], deleted: [] as unknown[], calls: [] as Record<string, unknown>[], insert: vi.fn(), rpc: vi.fn(), open: vi.fn(), bank: vi.fn() }));
vi.mock("../supabase/server", () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => table === "budget_accounts" ? { select: () => ({ eq: () => ({ single: async () => ({ data: { owner_id: "owner" }, error: null }) }) }) } : {
      insert: async (part: typeof mocks.parts[number]) => { mocks.parts.push(part); return mocks.insert(part) ?? { error: null }; },
      delete: () => ({ eq: async (_: string, id: unknown) => { mocks.deleted.push(id); return { error: null }; } }),
    },
    rpc: async (_: string, given: Record<string, unknown>) => { mocks.calls.push(given); return mocks.rpc(given); },
  }),
}));
vi.mock("../plaid/backup", () => ({ openBackup: mocks.open, restorePlaid: mocks.bank }));
import type { UserBackupData } from "../backup-utils";
import { restoreBackup, RestoreError } from "../restore-backup";
import { BACKUP_DATA_TYPES, type BackupDataType } from "../backup-data-types";

/** Made up. */
const file = (over: object = {}) => ({
  version: "2.4", created_at: "2026-10-01", created_by: "me", account: { id: 1, name: "Personal", created_at: "2025-01-01" }, included_types: [...BACKUP_DATA_TYPES],
  accounts: [{ id: 5, name: "Checking" }], categories: [{ id: 7, name: "Groceries" }], credit_cards: [], merchant_groups: [], transactions: [], transaction_splits: [], loans: [], ...over,
}) as unknown as UserBackupData;
const restore = (backup = file(), options?: Parameters<typeof restoreBackup>[3]) => restoreBackup(1, "me", backup, options);
const sent = (kind: string) => mocks.parts.filter((part) => part.kind === kind).flatMap(({ rows }) => rows);
const failure = async (promise: Promise<unknown>) => { const error = await promise.then(() => null, (error) => error); expect(error).toBeInstanceOf(RestoreError); return error as RestoreError; };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(mocks, { parts: [], deleted: [], calls: [] });
  mocks.insert.mockReturnValue(undefined);
  mocks.rpc.mockReturnValue({ data: { accounts: { 5: 5 }, cards: {} }, error: null });
  mocks.open.mockReturnValue({ items: [] });
});

describe("what a restore replaces", () => {
  const kinds = async (backup: UserBackupData, selected?: BackupDataType[]) => { mocks.calls = []; await restore(backup, { selected }); return mocks.calls[0].p_kinds as string[]; };
  it("is everything the backup says something about, even that there was none", async () => {
    const all = ["accounts", "categories", "credit_cards", "loans", "transactions", "transaction_splits", "merchant_groups"];
    expect(new Set(await kinds(file()))).toEqual(new Set(all));
    // The page picks what it can show, which is what there was some of.
    expect(new Set(await kinds(file(), ["accounts", "categories"]))).toEqual(new Set(all));
  });
  it("is only what was picked, and what that needs, when that isn't everything", async () => {
    expect(await kinds(file(), ["categories"])).toEqual(["categories"]);
    expect(await kinds(file({ transactions: [{ id: 1 }] }), ["transactions"])).toEqual(["accounts", "transactions"]);
  });
  it("leaves alone what a partial or older backup doesn't have", async () => {
    expect(await kinds(file({ included_types: ["categories"], accounts: [] }))).toEqual(["categories"]);
    // An export through the API has no chats in it.
    const { loans: _, ...older } = file() as unknown as Record<string, unknown>;
    expect(await kinds({ ...older, included_types: undefined, ai_conversations: undefined } as never)).not.toEqual(expect.arrayContaining(["loans"]));
  });
  it("never empties the bills or bank connections of somebody who had none yet", async () => {
    expect(await kinds(file({ recurring_charges: [], plaid_connections: [] }))).not.toEqual(expect.arrayContaining(["recurring_charges"]));
    expect(await kinds(file({ recurring_charges: [{ id: 1 }] }))).toContain("recurring_charges");
    expect(mocks.open).not.toHaveBeenCalled();
  });
});

describe("sending the records", () => {
  it("sends big ones in parts that belong together, and says how many there are", async () => {
    const transactions = Array.from({ length: 2300 }, (_, id) => ({ id, description: id < 3 ? "x".repeat(400_000) : "Shop" }));
    await restore(file({ transactions }), { keepFrom: "2026-10-05" });
    expect(sent("transactions")).toEqual(transactions);
    const parts = mocks.parts.filter(({ kind }) => kind === "transactions");
    expect(parts.map(({ part }) => part)).toEqual(parts.map((_, n) => n));
    for (const { rows } of parts) expect([rows.length <= 1000, JSON.stringify(rows).length < 1_300_000]).toEqual([true, true]);
    expect(new Set(mocks.parts.map(({ restore_id, budget_account_id }) => `${restore_id} ${budget_account_id}`))).toEqual(new Set([`${mocks.calls[0].p_restore} 1`]));
    expect(mocks.calls[0]).toMatchObject({ p_budget: 1, p_person: "me", p_rows: 2302, p_file: { id: 1, created_at: "2025-01-01", created_by: "me" }, p_keep_from: "2026-10-05" });
    expect(mocks.deleted).toEqual([]);
  });
  it("leaves out what another budget has now", async () => {
    await restore(file(), { leaveOut: { records: [{ type: "accounts", id: 5 }], transactions: [], sources: [] } });
    // It's still one of the things being replaced, so it goes from here as well.
    expect([sent("accounts"), mocks.calls[0].p_kinds]).toEqual([[], expect.arrayContaining(["accounts"])]);
  });
  it("brings an import that doesn't exist anymore back as a record of it", async () => {
    const setup = { id: 3, source_type: "teller", is_active: true };
    await restore(file({ automatic_import_setups: [setup, { id: 4, source_type: "email", is_active: true }], queued_imports: [{ id: 1, import_setup_id: 3, csv_file_name: "Teller Account Transactions" }, { id: 2, import_setup_id: 4, csv_file_name: "Statement" }] }));
    expect(sent("automatic_import_setups").map(({ source_type, is_active }) => [source_type, is_active])).toEqual([["archived", false], ["email", true]]);
    expect(sent("queued_imports").map(({ csv_file_name }) => csv_file_name)).toEqual(["Archived Account Transactions", "Statement"]);
  });
  it("doesn't guess who made a change that an older backup doesn't say", async () => {
    await restore(file({ category_balance_audit: [{ id: 1 }, { id: 2, made_by: "them" }] }));
    expect(sent("category_balance_audit")).toEqual([{ id: 1, made_by: null }, { id: 2, made_by: "them" }]);
  });
  it("puts a tag on the whole purchase when an older backup doesn't say which part it's on", async () => {
    await restore(file({ transactions: [{ id: 7 }], tags: [{ id: 1 }], transaction_tags: [{ id: 1, transaction_id: 7, tag_id: 1 }, { id: 2, transaction_id: 7, tag_id: 1, split_id: 4 }] }));
    expect(sent("transaction_tags").map(({ split_id }) => split_id)).toEqual([null, 4]);
  });
});

describe("when something goes wrong", () => {
  it("says nothing changed, and leaves nothing behind", async () => {
    mocks.rpc.mockReturnValue({ data: null, error: { code: "23502", message: "null value" } });
    expect((await failure(restore())).message).toContain("nothing changed");
    expect(mocks.deleted).toEqual([mocks.calls[0].p_restore]);
    mocks.insert.mockReturnValue({ error: { code: "57014", message: "timeout" } });
    mocks.calls = [];
    expect((await failure(restore())).message).toContain("nothing changed");
    // It never got to restoring half of it.
    expect(mocks.calls).toEqual([]);
  });
  it("tells a refusal, a busy budget and a lost answer apart", async () => {
    mocks.rpc.mockReturnValue({ data: null, error: { code: "42501", message: "Only somebody who can edit" } });
    expect(await failure(restore())).toMatchObject({ status: 403 });
    mocks.rpc.mockReturnValue({ data: { problem: "busy" }, error: null });
    expect(await failure(restore())).toMatchObject({ status: 409, message: expect.stringContaining("Wait a minute") });
    mocks.rpc.mockReturnValue({ data: null, error: { code: "", message: "TypeError: fetch failed" } });
    const lost = await failure(restore());
    expect(lost.message).toContain("can’t tell");
    expect(lost.message).not.toContain("nothing changed");
  });
});

describe("bank connections", () => {
  const banks = { plaid_connections: ["sealed"] };
  it("come back last, with the accounts they had", async () => {
    await restore(file(banks));
    expect(mocks.open).toHaveBeenCalledWith(1, "owner", ["sealed"]);
    expect(mocks.bank).toHaveBeenCalledWith(1, { items: [] }, new Map([[5, 5]]), new Map());
    expect(sent("plaid_connections")).toEqual([]);
  });
  it("are checked before anything changes", async () => {
    mocks.open.mockImplementation(() => { throw Error("Invalid Plaid backup"); });
    expect((await failure(restore(file(banks)))).message).toContain("nothing was restored");
    expect([mocks.parts, mocks.calls]).toEqual([[], []]);
    // Without them, the rest can be restored.
    await restore(file({ ...banks, transactions: [{ id: 1 }] }), { selected: ["categories"] });
    expect(mocks.calls).toHaveLength(1);
  });
  it("stay behind when the backup is from another budget", async () => {
    await restore(file({ ...banks, account: { id: 2, name: "Rentals", created_at: "2025-01-01" } }));
    expect([mocks.open.mock.calls, mocks.bank.mock.calls]).toEqual([[], []]);
  });
  it("say so when only they didn't make it", async () => {
    mocks.bank.mockRejectedValue(Error("offline"));
    const error = await failure(restore(file(banks)));
    expect(error.message).toMatch(/^Your backup is back, except/);
  });
});
