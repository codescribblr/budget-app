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
  category_monthly_funding: [{ category_id: 12 }, { category_id: 10 }], category_balance_audit: [{ category_id: 12 }, { category_id: 11 }],
  income_settings: [], pre_tax_deductions: [], settings: [],
  goals: [{ id: 1, linked_account_id: 1 }, { id: 2, linked_category_id: 12 }, { id: 3, linked_account_id: 2, funding_category_id: 12 }, { id: 4, linked_non_cash_asset_id: 8 }, { id: 5, linked_loan_id: 7 }],
  recurring_transactions: [{ id: 1, account_id: 1, category_id: 10 }, { id: 2, account_id: 2, category_id: 12 }],
  automatic_import_setups: [{ id: 1, target_account_id: 1 }, { id: 2, target_account_id: null }], queued_imports: [{ id: 1, target_credit_card_id: 5 }, { id: 2, target_account_id: 2, suggested_category_id: 12 }],
} as unknown as UserBackupData;
const elsewhere = ([["accounts", 1], ["credit_cards", 5], ["loans", 7], ["non_cash_assets", 8], ["categories", 12], ["pending_checks", 3]] as const).map(([type, id]) => ({ type, id }));

describe("leaving out what moved", () => {
  const left = withoutMoved(backup, { records: elsewhere, transactions: [105] }) as unknown as Record<string, Record<string, unknown>[]>;
  const ids = (type: string) => left[type].map(({ id }) => id);
  it("leaves out the accounts and everything that went with them", () => {
    expect([ids("accounts"), ids("credit_cards"), ids("loans"), ids("non_cash_assets"), ids("pending_checks")]).toEqual([[2], [], [], [], []]);
    expect(ids("transactions")).toEqual([101, 104, 106]);
    expect(left.transaction_splits.map(({ transaction_id, category_id }) => [transaction_id, category_id])).toEqual([[101, 10], [101, 12], [104, 12], [104, 10]]);
    expect(left.transaction_tags).toEqual([{ transaction_id: 101, tag_id: 1 }]);
    // The one that was never matched stays, so the same file isn't brought in again.
    expect(ids("imported_transactions")).toEqual([201, 202]);
    expect(ids("goals")).toEqual([3]);
    expect([ids("recurring_transactions"), ids("automatic_import_setups"), ids("queued_imports")]).toEqual([[2], [2], [2]]);
  });
  it("keeps a moved envelope's name for what stays, but none of its money or rules", () => {
    expect(left.categories).toEqual([backup.categories[0], backup.categories[1], { id: 12, name: "Repairs", current_balance: 0, monthly_amount: 0, is_archived: true }]);
    expect([left.category_monthly_funding, left.merchant_category_rules]).toEqual([[{ category_id: 10 }], [{ category_id: 10 }]]);
    expect(left.category_balance_audit).toEqual([{ category_id: 11 }]);
    expect([left.goals[0].funding_category_id, left.recurring_transactions[0].category_id, left.queued_imports[0].suggested_category_id]).toEqual([null, null, null]);
  });
  it("drops the envelope when nothing that stays used it", () => {
    const mostly = withoutMoved({ ...backup, transaction_splits: [{ transaction_id: 100, category_id: 12 }] }, { records: elsewhere, transactions: [] });
    expect(mostly.categories.map(({ id }) => id)).toEqual([10, 11]);
  });
  it("changes nothing when nothing moved", () => expect(withoutMoved(backup, { records: [], transactions: [] })).toEqual({ ...backup, goals: backup.goals!.map((goal) => ({ ...goal, funding_category_id: goal.funding_category_id })), queued_imports: backup.queued_imports!.map((item) => ({ ...item, suggested_category_id: item.suggested_category_id })) }));
});

describe("what a person is asked", () => {
  const facts = backupFacts(backup);
  const check: RestoreCheck = { elsewhere: facts.records.filter(({ id, type }) => type === "accounts" && id === 1).map((record) => ({ ...record, budget: "Rentals" })), lost: [{ type: "accounts", id: 9, name: "Elm savings" }], other: null };
  it("reads what it needs from a backup, and nothing else from a request", () => {
    expect(facts.budget).toEqual({ id: 3, name: "Personal" });
    expect(facts.records).toContainEqual({ type: "pending_checks", id: 3, name: "Roofer" });
    expect(readFacts(JSON.parse(JSON.stringify(facts)))).toEqual(facts);
    expect(backupFacts({ accounts: [{ id: 1, name: "A" }] }).budget).toBeNull();
    for (const bad of [null, {}, { records: [{ type: "user_profiles", id: 1, name: "" }] }, { records: [{ type: "accounts", id: "1", name: "" }] }, { records: [], budget: { id: 1 } }]) expect(readFacts(bad)).toBeNull();
  });
  it("only counts the kinds being restored, and an account's history as part of it", () => {
    expect(needsAnswer(checkFor(check, ["categories"]))).toBe(false);
    expect(checkFor(check, ["transactions"])).toMatchObject({ elsewhere: [], lost: [{ id: 9 }] });
    expect(checkFor(check, ["accounts"])).toEqual(check);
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
  expect(validateImportSelection(full, getTypesPresentInBackup(full))).toMatchObject({ valid: true, resolvedTypes: ["accounts", "transactions"] });
  expect(validateImportSelection(plain, ["transactions"]).valid).toBe(true);
  expect(validateImportSelection({ ...plain, included_types: ["accounts", "transactions"] }, ["transactions"])).toMatchObject({ valid: false, missingDependencies: ["credit_cards", "merchant_groups"] });
  expect(validateImportSelection({ version: "1", created_at: "x", accounts: [{ id: 1 }], transactions: [{ id: 1 }] }, ["transactions"]).valid).toBe(false);
});
