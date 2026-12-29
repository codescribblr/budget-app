import { beforeEach, describe, expect, it, vi } from "vitest";
import { importAccountDataForAccount, importUserDataFromFile, type UserBackupData } from "../backup-utils";

// The database refuses a review or suggestion written with a person's own
// sign-in (migration 151), so this stand-in does too. New rows get new IDs.
const BUDGET = 101;
const ME = "11111111-1111-4111-8111-111111111111";
const db = vi.hoisted(() => ({ added: {} as Record<string, Record<string, any>[]>, tags: [] as { id: number }[], nextId: 0 }));

vi.mock("../supabase/server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const answer = (key: string) => async (input: unknown, init: RequestInit = {}) => {
    const table = new URL(String(input)).pathname.split("/").pop()!;
    if (init.method !== "POST") return Response.json(table === "tags" && init.method === "GET" ? db.tags : []);
    const rows = JSON.parse(String(init.body)) as Record<string, any>[];
    if (key === "person" && table === "queued_imports" && rows.some((row) => row.category_review || row.category_suggestion))
      return Response.json({ code: "42501", message: "Use the revision-checked review command." }, { status: 403 });
    const added = rows.map((row) => ({ ...row, id: ++db.nextId }));
    (db.added[table] ??= []).push(...added);
    return Response.json(added.map(({ id }) => ({ id })), { status: 201 });
  };
  const client = (key: string) => createClient("https://db.test", key, { global: { fetch: answer(key) as typeof fetch } });
  return { createServiceRoleClient: () => client("server"), createPersonClient: () => client("person") };
});
vi.mock("../supabase-queries", async () => ({
  getAuthenticatedUser: async () => ({ supabase: ((await import("../supabase/server")) as any).createPersonClient(), user: { id: "11111111-1111-4111-8111-111111111111" } }),
}));
vi.mock("../account-context", () => ({ getActiveAccountId: async () => 101, userHasAccountWriteAccess: async () => true, userHasOwnAccount: async () => true }));

const patch = (changes: object = {}) => ({
  date: "2026-03-04", description: "Corner shop", total_amount: 30, transaction_type: "expense", account_id: 1, credit_card_id: null,
  is_historical: false, tag_ids: [5, 99], splits: [{ category_id: 2, amount: 10, tag_ids: [5] }, { category_id: 3, amount: 20 }], ...changes,
});
const review = (state: string, changes?: object) => ({
  state, patch: patch(changes), merchant: "Shop", forceImport: true, actor: "someone-else", savedAt: "2026-03-05T00:00:00Z", suggestion: { outcome: "auto", categoryId: 2 },
});
const row = (description: string, status: string, more: object = {}) => ({
  id: 50, account_id: 7, import_setup_id: 8, transaction_date: "2026-03-04", description, merchant: "Shop", amount: 30, transaction_type: "expense",
  hash: description, status, source_batch_id: "batch", target_account_id: 1, suggested_category_id: 2, imported_transaction_id: null, tag_ids: [5, 99],
  duplicate_review_exclusions: [], category_review: null, category_suggestion: null, ...more,
});
const backup = (...queued_imports: object[]) => ({
  version: "2.4", created_at: "2026-12-29",
  accounts: [{ id: 1, name: "Bank" }], categories: [{ id: 2, name: "Food" }, { id: 3, name: "Home" }], credit_cards: [{ id: 4, name: "Card" }],
  tags: [{ id: 5, name: "Trip" }], transactions: [{ id: 6, description: "Earlier", total_amount: 30 }], csv_import_templates: [{ id: 9, name: "Bank file" }],
  automatic_import_setups: [{ id: 8, source_type: "manual" }], queued_imports,
  net_worth_snapshots: [{ id: 10, net_worth: 1 }],
}) as unknown as UserBackupData;

const signedIn = (data: UserBackupData) => importUserDataFromFile(data);
const withKey = (data: UserBackupData) => importAccountDataForAccount(BUDGET, ME, data);
const id = (table: string, name: string) => db.added[table].find((entry) => entry.name === name || entry.description === name)!.id;
const restored = (description: string) => db.added.queued_imports.find((entry) => entry.description === description)!;

describe.each([["a person's own restore", signedIn], ["an API key's restore", withKey]])("waiting imports in %s", (_, restore) => {
  beforeEach(() => { db.added = {}; db.tags = []; db.nextId = 1000; });

  it("come back with each review, pointing at the restored envelopes, account and tags", async () => {
    await restore(backup(
      row("Reviewed", "pending", { category_review: review("reviewed"), duplicate_review_exclusions: [6, 99] }),
      row("Skipped", "pending", { category_review: review("skipped", { splits: [] }) }),
      row("Done", "imported", { category_review: review("reviewed", { account_id: null, credit_card_id: 4 }), imported_transaction_id: 6 }),
      row("Untouched", "pending"),
    ));
    const food = id("categories", "Food"), trip = id("tags", "Trip"), bank = id("accounts", "Bank");
    expect(restored("Reviewed")).toMatchObject({
      account_id: BUDGET, status: "pending", target_account_id: bank, tag_ids: [trip], duplicate_review_exclusions: [id("transactions", "Earlier")],
      category_review: {
        state: "reviewed", merchant: "Shop", forceImport: true, actor: ME, savedAt: "2026-03-05T00:00:00Z",
        patch: patch({ account_id: bank, tag_ids: [trip], splits: [{ category_id: food, amount: 10, tag_ids: [trip] }, { category_id: id("categories", "Home"), amount: 20 }] }),
      },
    });
    expect(restored("Skipped").category_review).toMatchObject({ state: "skipped", patch: { splits: [] } });
    expect(restored("Done")).toMatchObject({ status: "imported", imported_transaction_id: id("transactions", "Earlier"), category_review: { state: "reviewed", patch: { account_id: null, credit_card_id: id("credit_cards", "Card") } } });
    expect(restored("Untouched")).toMatchObject({ category_review: null, suggested_category_id: food });
    // What comes after the waiting imports is restored too.
    expect(db.added.net_worth_snapshots).toHaveLength(1);
  });

  it("ask for a review again when its envelope or account isn't in the backup", async () => {
    await restore(backup(
      row("No envelope", "pending", { category_review: review("reviewed", { splits: [{ category_id: 2, amount: 10 }, { category_id: 404, amount: 20 }] }) }),
      row("No account", "pending", { category_review: review("reviewed", { account_id: 404 }) }),
      row("Not a review", "pending", { category_review: { state: "reviewed" } }),
      row("Still skipped", "pending", { category_review: review("skipped", { splits: [{ category_id: 404, amount: 30 }] }) }),
    ));
    expect(["No envelope", "No account", "Not a review"].map((name) => restored(name).category_review)).toEqual([null, null, null]);
    expect(restored("Still skipped").category_review).toMatchObject({ state: "skipped", patch: { splits: [] } });
  });

  it("keep a suggested envelope, but not a file's word that it was sure", async () => {
    await restore(backup(row("Suggested", "pending", { suggested_category_id: 2, category_suggestion: { outcome: "auto", automaticBasis: "ai", categoryId: 3, ai: { confidence: 1 } } })));
    expect(restored("Suggested")).toMatchObject({ category_review: null, suggested_category_id: id("categories", "Home") });
    expect(restored("Suggested").category_suggestion ?? null).toBeNull();
    expect(JSON.stringify(db.added.queued_imports)).not.toContain("confidence");
  });
});

it("a restore of only the waiting imports keeps tags and duplicate choices that weren't replaced", async () => {
  db.added = {}; db.tags = [{ id: 5 }]; db.nextId = 1000;
  await importUserDataFromFile(backup(row("Reviewed", "pending", { category_review: review("reviewed"), duplicate_review_exclusions: [6] })), { selectedTypes: ["queued_imports"] });
  expect(db.added.tags).toBeUndefined();
  expect(restored("Reviewed")).toMatchObject({ tag_ids: [5], duplicate_review_exclusions: [6], category_review: { patch: { tag_ids: [5] } } });
});
