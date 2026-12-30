import { describe, expect, it } from "vitest";
import { BACKUP_DATA_TYPES, getTypesPresentInBackup, validateImportSelection } from "../backup-data-types";
import type { UserBackupData } from "../backup-utils";
import { backupFacts, checkFor, checkKey, needsAnswer, readFacts, recordNames, withoutMoved, type RestoreCheck } from "../restore-check";

/** Made up. Oak checking (1), its card (5), the house (8), its loan (7) and Repairs (12) moved. Home checking (2) and Groceries (10) stayed. */
const backup = {
  version: "2.4", created_at: "2026-10-01", account: { id: 3, name: "Personal" },
  accounts: [{ id: 1, name: "Oak checking" }, { id: 2, name: "Home checking" }],
  credit_cards: [{ id: 5, name: "Oak card" }], loans: [{ id: 7, name: "Oak mortgage", linked_non_cash_asset_id: 8 }], non_cash_assets: [{ id: 8, name: "Oak house" }],
  categories: [{ id: 10, name: "Groceries", current_balance: 50, monthly_amount: 100 }, { id: 11, name: "Taxes", current_balance: 9, monthly_amount: 9 }, { id: 12, name: "Repairs", current_balance: 70, monthly_amount: 20 }],
  income_streams: [], pending_checks: [{ id: 3, description: "Roofer" }],
  transactions: [
    { id: 100, account_id: 1, credit_card_id: null }, { id: 101, account_id: 2, credit_card_id: null }, { id: 102, account_id: null, credit_card_id: 5 },
    // No account: all Repairs, split with Groceries, moved by itself, and not in any envelope.
    { id: 103, account_id: null, credit_card_id: null }, { id: 104, account_id: null, credit_card_id: null }, { id: 105, account_id: null, credit_card_id: null }, { id: 106, account_id: null, credit_card_id: null },
  ],
  transaction_splits: [[100, 12], [101, 10], [101, 12], [102, 11], [103, 12], [104, 12], [104, 10], [105, 12], [105, 10]].map(([transaction_id, category_id], n) => ({ id: n, transaction_id, category_id })),
  transaction_tags: [{ transaction_id: 100, tag_id: 1 }, { transaction_id: 101, tag_id: 1 }],
  imported_transactions: [{ id: 200, hash: "a" }, { id: 201, hash: "b" }, { id: 202, hash: "never matched" }],
  imported_transaction_links: [{ imported_transaction_id: 200, transaction_id: 100 }, { imported_transaction_id: 201, transaction_id: 101 }],
  merchant_groups: [], merchant_mappings: [], merchant_category_rules: [{ category_id: 12 }, { category_id: 10 }],
  tag_rules: [{ id: 1, rule_type: "category", rule_value: "12" }, { id: 2, rule_type: "category", rule_value: "10" }, { id: 3, rule_type: "merchant", rule_value: "12" }],
  csv_import_templates: [{ id: 1, target_account_id: 1 }, { id: 2, target_account_id: null }],
  // Water is only paid from Oak checking, Phone from both, and nothing has been paid for Gym yet.
  recurring_charges: [{ name: "Water", payments: [100, 105] }, { name: "Phone", payments: [100, 101] }, { name: "Gym", payments: [] }],
  category_monthly_funding: [{ category_id: 12 }, { category_id: 10 }], category_balance_audit: [{ category_id: 12 }, { category_id: 11 }],
  income_settings: [], pre_tax_deductions: [], settings: [],
  goals: [{ id: 1, linked_account_id: 1 }, { id: 2, linked_category_id: 12 }, { id: 3, linked_account_id: 2, funding_category_id: 12 }, { id: 4, linked_non_cash_asset_id: 8 }, { id: 5, linked_loan_id: 7 }],
  // The last two have no account, so they're wherever their envelope is.
  recurring_transactions: [{ id: 1, account_id: 1, category_id: 10 }, { id: 2, account_id: 2, category_id: 12 }, { id: 3, account_id: null, category_id: 12 }, { id: 4, account_id: null, category_id: 10 }],
  // What was found for the bill on Home checking (2), and for one that moved.
  recurring_transaction_matches: [{ id: 1, recurring_transaction_id: 2, transaction_id: 101 }, { id: 2, recurring_transaction_id: 2, transaction_id: 100 }, { id: 3, recurring_transaction_id: 1, transaction_id: 101 }],
  account_balance_audit: [{ id: 1, account_id: 1 }, { id: 2, account_id: 2 }], credit_card_balance_audit: [{ id: 1, credit_card_id: 5 }], loan_balance_audit: [{ id: 1, loan_id: 7 }], asset_value_audit: [{ id: 1, asset_id: 8 }],
  // Emailed statements (3) went along by themselves. One of them was for Home checking.
  automatic_import_setups: [{ id: 1, source_type: "email", target_account_id: 1 }, { id: 2, source_type: "manual", target_account_id: null }, { id: 3, source_type: "email", bank_name: "Oak Bank", target_account_id: null }],
  queued_imports: [{ id: 1, import_setup_id: 2, target_credit_card_id: 5 }, { id: 2, import_setup_id: 2, target_account_id: 2, suggested_category_id: 12 }, { id: 3, import_setup_id: 3 }],
} as unknown as UserBackupData;
const elsewhere = ([["accounts", 1], ["credit_cards", 5], ["loans", 7], ["non_cash_assets", 8], ["categories", 12], ["pending_checks", 3]] as const).map(([type, id]) => ({ type, id }));

describe("leaving out what moved", () => {
  const left = withoutMoved(backup, { records: elsewhere, transactions: [105], sources: [3] }) as unknown as Record<string, Record<string, unknown>[]>;
  const ids = (type: string) => left[type].map(({ id }) => id);
  it("leaves out the accounts and everything that went with them", () => {
    expect([ids("accounts"), ids("credit_cards"), ids("loans"), ids("non_cash_assets"), ids("pending_checks")]).toEqual([[2], [], [], [], []]);
    expect(ids("transactions")).toEqual([101, 104, 106]);
    expect(left.transaction_splits.map(({ transaction_id, category_id }) => [transaction_id, category_id])).toEqual([[101, 10], [101, 12], [104, 12], [104, 10]]);
    expect(left.transaction_tags).toEqual([{ transaction_id: 101, tag_id: 1 }]);
    // The one that was never matched stays, so the same file isn't brought in again.
    expect(ids("imported_transactions")).toEqual([201, 202]);
    expect(ids("goals")).toEqual([3]);
    expect([ids("recurring_transactions"), ids("automatic_import_setups"), ids("queued_imports"), ids("csv_import_templates")]).toEqual([[2, 4], [2], [2], [2]]);
    expect(["recurring_transaction_matches", "account_balance_audit", "credit_card_balance_audit", "loan_balance_audit", "asset_value_audit"].map(ids)).toEqual([[1], [2], [], [], []]);
    expect(left.recurring_charges.map(({ name }) => name)).toEqual(["Phone", "Gym"]);
  });
  it("keeps a moved envelope's name for what stays, but none of its money or rules", () => {
    expect(left.categories).toEqual([backup.categories[0], backup.categories[1], { id: 12, name: "Repairs", current_balance: 0, monthly_amount: 0, is_archived: true }]);
    expect([left.category_monthly_funding, left.merchant_category_rules]).toEqual([[{ category_id: 10 }], [{ category_id: 10 }]]);
    expect(left.category_balance_audit).toEqual([{ category_id: 11 }]);
    expect(ids("tag_rules")).toEqual([2, 3]);
    expect([left.goals[0].funding_category_id, left.recurring_transactions[0].category_id, left.queued_imports[0].suggested_category_id]).toEqual([null, 12, null]);
  });
  it("drops the envelope when nothing that stays used it", () => {
    const mostly = withoutMoved({ ...backup, transaction_splits: [{ transaction_id: 100, category_id: 12 }] }, { records: elsewhere, transactions: [], sources: [] });
    expect(mostly.categories.map(({ id }) => id)).toEqual([10, 11]);
    expect(mostly.recurring_transactions!.map(({ id, category_id }) => [id, category_id])).toEqual([[2, null], [4, 10]]);
  });
  it("puts what stays in another envelope with the same name, when there is one", () => {
    const named = (categories: { id: number; name: string; is_archived?: boolean; is_system?: boolean }[]) => withoutMoved<UserBackupData>({ ...backup, categories: categories.map((envelope) => ({ is_archived: false, is_system: false, ...envelope })),
      transaction_splits: [{ transaction_id: 101, category_id: 12 }, { transaction_id: 104, category_id: 13 }, { transaction_id: 104, category_id: 10 }] }, { records: [...elsewhere, { type: "categories", id: 13 }], transactions: [], sources: [] });
    const twin = named([{ id: 9, name: "repairs ", is_archived: true }, { id: 10, name: " REPAIRS" }, { id: 12, name: "Repairs" }, { id: 13, name: "Repairs", is_system: true }]);
    expect(twin.categories.map(({ id, is_archived }) => [id, is_archived])).toEqual([[9, true], [10, false], [13, true]]);
    expect(twin.transaction_splits.map(({ category_id }) => category_id)).toEqual([10, 13, 10]);
    // Two that moved share the one that's left for them.
    const both = named([{ id: 10, name: "Groceries" }, { id: 12, name: "Repairs" }, { id: 13, name: "repairs" }]);
    expect([both.categories.map(({ id }) => id), both.transaction_splits.map(({ category_id }) => category_id)]).toEqual([[10, 12], [12, 12, 10]]);
  });
  it("asks people to pick again for an import that was going in an envelope that left", () => {
    const waiting = (id: number, picked: object) => ({ id, import_setup_id: 2, target_account_id: 2, category_review: null, category_suggestion: null, ...picked });
    const review = (...envelopes: number[]) => ({ state: "reviewed", patch: { splits: envelopes.map((category_id) => ({ category_id, amount: 1 })) } });
    const { queued_imports: queued } = withoutMoved<UserBackupData>({ ...backup, queued_imports: [waiting(1, { category_review: review(10, 12) }), waiting(2, { category_suggestion: { categoryId: 12 } }), waiting(3, { category_review: review(10), category_suggestion: { categoryId: 10 } }), waiting(4, { category_suggestion: { categoryId: null } })] },
      { records: elsewhere, transactions: [], sources: [] });
    expect(queued!.map(({ category_review, category_suggestion }) => [category_review, category_suggestion])).toEqual([[null, null], [null, null], [review(10), { categoryId: 10 }], [null, { categoryId: null }]]);
  });
  it("closes a source that went along when something here still came from it", () => {
    const { automatic_import_setups: sources, queued_imports: queued } = withoutMoved<UserBackupData>({ ...backup, queued_imports: [{ id: 3, import_setup_id: 3 }, { id: 4, import_setup_id: 3, target_account_id: 2 }] }, { records: elsewhere, transactions: [], sources: [3] });
    expect(queued!.map(({ id }) => id)).toEqual([4]);
    expect(sources!.map(({ id, source_type, is_active, source_config, integration_name }) => [id, source_type, is_active, source_config, integration_name]))
      .toEqual([[2, "manual", undefined, undefined, undefined], [3, "archived", false, {}, "Oak Bank import history"]]);
  });
  it("changes nothing when nothing moved", () => expect(withoutMoved(backup, { records: [], transactions: [], sources: [] })).toEqual({ ...backup, goals: backup.goals!.map((goal) => ({ ...goal, funding_category_id: goal.funding_category_id })), queued_imports: backup.queued_imports!.map((item) => ({ ...item, suggested_category_id: item.suggested_category_id })) }));
});

describe("what a person is asked", () => {
  const facts = backupFacts(backup);
  const check: RestoreCheck = { elsewhere: facts.records.filter(({ id, type }) => type === "accounts" && id === 1).map((record) => ({ ...record, budget: "Rentals" })), lost: [{ type: "accounts", id: 9, name: "Elm savings" }], other: null };
  it("reads what it needs from a backup, and nothing else from a request", () => {
    expect([facts.budget, facts.made]).toEqual([{ id: 3, name: "Personal" }, "2026-10-01"]);
    expect(facts.records).toContainEqual({ type: "pending_checks", id: 3, name: "Roofer" });
    expect(readFacts(JSON.parse(JSON.stringify(facts)))).toEqual(facts);
    expect(backupFacts({ accounts: [{ id: 1, name: "A" }], created_at: "a while ago" })).toMatchObject({ budget: null, made: null });
    for (const bad of [null, {}, { records: [{ type: "user_profiles", id: 1, name: "" }] }, { records: [{ type: "accounts", id: "1", name: "" }] }, { records: [], budget: { id: 1 } }]) expect(readFacts(bad)).toBeNull();
  });
  it("only counts the kinds being restored, and nothing as lost when the rest of the budget stays", () => {
    expect(needsAnswer(checkFor(check, { mode: "some", types: ["categories"] }))).toBe(false);
    expect(checkFor(check, { mode: "some", types: ["accounts"] })).toEqual({ ...check, lost: [] });
    expect(checkFor(check, { mode: "whole", types: ["accounts", "categories"] })).toEqual(check);
    expect(checkFor(check, { mode: "most", types: ["categories"] })).toEqual({ ...check, elsewhere: [], lost: [] });
  });
  it("takes an answer only for what was shown", () => {
    expect(checkKey(check)).toBe(checkKey({ ...check, elsewhere: [...check.elsewhere].reverse() }));
    const others: RestoreCheck[] = [{ ...check, lost: [] }, { ...check, elsewhere: [] }, { ...check, other: { name: "Rentals", stays: true } }];
    expect(new Set([check, ...others].map(checkKey)).size).toBe(4);
  });
  it("names accounts before envelopes", () => {
    expect(recordNames([{ type: "categories", id: 1, name: "Repairs" }, { type: "loans", id: 1, name: "Mortgage" }, { type: "accounts", id: 1, name: "Checking" }])).toBe("Checking, Mortgage and Repairs");
  });
});

it("can restore a budget that has no cards, but not a file that left something out", () => {
  const plain = { version: "2.4", created_at: "x", accounts: [{ id: 1 }], transactions: [{ id: 1 }], merchant_groups: [], credit_cards: [] };
  const full = { ...plain, included_types: [...BACKUP_DATA_TYPES] };
  expect(validateImportSelection(full, getTypesPresentInBackup(full)).valid).toBe(true);
  expect(validateImportSelection(plain, ["transactions"]).valid).toBe(true);
  expect(validateImportSelection({ ...plain, included_types: ["accounts", "transactions"] }, ["transactions"])).toMatchObject({ valid: false, missingDependencies: ["credit_cards", "merchant_groups"] });
  expect(validateImportSelection({ version: "1", created_at: "x", accounts: [{ id: 1 }], transactions: [{ id: 1 }] }, ["transactions"]).valid).toBe(false);
});

it("can restore a file from before backups held assets, unless something in it links to one", () => {
  const old = { version: "2.3", created_at: "x", accounts: [{ id: 1 }], loans: [{ id: 1 }] };
  expect(validateImportSelection(old, ["accounts", "loans"]).valid).toBe(true);
  expect(validateImportSelection({ ...old, loans: [{ id: 1, linked_non_cash_asset_id: 4 }] }, ["loans"])).toMatchObject({ valid: false, missingDependencies: ["non_cash_assets"] });
  expect(validateImportSelection({ ...old, included_types: ["accounts", "loans"] }, ["loans"]).valid).toBe(false);
});
