/** A made-up budget with at least one record of every kind, to check what a restore changes. */
export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Tables = Record<string, Row[]>;

const BUDGET = 101;
const ME = "11111111-1111-4111-8111-111111111111";
const CHAT = "22222222-2222-4222-8222-222222222222";
const NEWER_CHAT = "33333333-3333-4333-8333-333333333333";

const at = (minute: number) => `2026-03-01T08:${String(minute).padStart(2, "0")}:00+00:00`;
const mine = { account_id: BUDGET, user_id: ME };
const ours = { budget_account_id: BUDGET, user_id: ME };
const change = { ...ours, old_balance: 0, new_balance: 10, change_amount: 10, change_type: "manual_edit" };

/** What the budget held when the backup was made. */
export const budgetThen = (): Tables => ({
  budget_accounts: [{ id: BUDGET, name: "Made up", owner_id: ME, public_id: "66666666-6666-4666-8666-666666666666" }],
  goals: [
    { ...mine, id: 1101, name: "Trip", target_amount: 900, goal_type: "envelope", linked_category_id: 1202, created_at: at(1) },
    { ...mine, id: 1102, name: "Pay off card", target_amount: 200, goal_type: "debt-paydown", purpose: "debt", linked_credit_card_id: 1401, funding_category_id: 1203, created_at: at(2) },
    { ...mine, id: 1103, name: "Retire", target_amount: 5000, goal_type: "asset-linked", purpose: "retirement", linked_non_cash_asset_id: 1501, created_at: at(3) },
  ],
  accounts: [
    { ...mine, id: 1301, name: "Everyday", account_type: "checking", balance: 100, linked_goal_id: 1101, created_at: at(4) },
    { ...mine, id: 1302, name: "Rainy day", account_type: "savings", balance: 50, linked_goal_id: null, created_at: at(4) },
  ],
  categories: [
    { ...mine, id: 1201, name: "Food", current_balance: 40, created_at: at(5) },
    { ...mine, id: 1202, name: "Travel", current_balance: 60, created_at: at(5) },
    { ...mine, id: 1203, name: "Card payment", current_balance: 5, created_at: at(5) },
  ],
  // The first ones can't be deleted while a goal is about them.
  credit_cards: [{ ...mine, id: 1401, name: "Blue card", current_balance: 20, created_at: at(6) }, { ...mine, id: 1403, name: "Old card", current_balance: 2, created_at: at(6) }],
  non_cash_assets: [{ account_id: BUDGET, id: 1501, name: "Index fund", asset_type: "investment", current_value: 3000, created_at: at(7) }, { account_id: BUDGET, id: 1503, name: "Bike", asset_type: "vehicle", current_value: 30, created_at: at(7) }],
  loans: [{ ...mine, id: 1601, name: "Car loan", balance: 700, linked_non_cash_asset_id: 1501, created_at: at(8) }],
  income_streams: [{ account_id: BUDGET, id: 1701, name: "Job", linked_non_cash_asset_id: 1501, created_at: at(9) }],
  merchant_groups: [{ ...mine, id: 1801, display_name: "Corner shop", created_at: at(10) }],
  merchant_mappings: [{ ...mine, id: 1811, merchant_group_id: 1801, pattern: "CORNER", normalized_pattern: "corner", created_at: at(10) }],
  merchant_category_rules: [{ ...mine, id: 1821, merchant_group_id: 1801, category_id: 1201, created_at: at(10) }],
  tags: [{ ...mine, id: 1901, name: "Holiday", created_at: at(11) }],
  tag_rules: [{ ...mine, id: 1911, tag_id: 1901, rule_type: "merchant", rule_value: "corner", created_at: at(11) }],
  transactions: [
    { ...ours, id: 2001, date: "2026-03-01", description: "Lunch", total_amount: 30, transaction_type: "expense", account_id: 1301, credit_card_id: null, merchant_group_id: 1801, created_at: at(12) },
    // Two that look the same, saved at the same moment.
    { ...ours, id: 2002, date: "2026-03-02", description: "Coffee", total_amount: 4, transaction_type: "expense", account_id: null, credit_card_id: 1401, merchant_group_id: null, created_at: at(12) },
    { ...ours, id: 2003, date: "2026-03-02", description: "Coffee", total_amount: 4, transaction_type: "expense", account_id: null, credit_card_id: 1401, merchant_group_id: null, created_at: at(12) },
  ],
  transaction_splits: [
    { id: 2101, transaction_id: 2001, category_id: 1201, amount: 10, created_at: at(13) },
    { id: 2102, transaction_id: 2001, category_id: 1202, amount: 20, created_at: at(13) },
    { id: 2103, transaction_id: 2002, category_id: 1201, amount: 4, created_at: at(13) },
    { id: 2104, transaction_id: 2003, category_id: 1202, amount: 4, created_at: at(13) },
  ],
  transaction_tags: [
    { id: 2201, transaction_id: 2001, tag_id: 1901, split_id: 2102, created_at: at(14) },
    { id: 2202, transaction_id: 2002, tag_id: 1901, split_id: null, created_at: at(14) },
  ],
  imported_transactions: [{ ...mine, id: 2301, import_date: at(12), source_file: "bank.csv", transaction_date: "2026-03-01", description: "Lunch", amount: 30, original_data: "{}", hash: "lunch", created_at: at(12) }],
  imported_transaction_links: [{ id: 2311, imported_transaction_id: 2301, transaction_id: 2001 }],
  recurring_transactions: [{ ...ours, id: 2401, merchant_name: "Coffee", frequency: "weekly", transaction_type: "expense", category_id: 1201, credit_card_id: 1401, account_id: null, merchant_group_id: null, created_at: at(15) }],
  recurring_transaction_matches: [{ id: 2411, recurring_transaction_id: 2401, transaction_id: 2002 }],
  duplicate_group_reviews: [{ budget_account_id: BUDGET, id: 2501, transaction_ids: [2002, 2003], group_fingerprint: "coffee", reviewed_by: ME }],
  csv_import_templates: [{ ...mine, id: 2601, template_name: "My bank", fingerprint: "bank", column_count: 3, target_account_id: 1301, target_credit_card_id: null, created_at: at(16) }],
  automatic_import_setups: [{ ...mine, id: 2701, source_type: "manual", source_identifier: "upload", target_account_id: 1301, target_credit_card_id: null, csv_mapping_template_id: 2601, created_by: ME, created_at: at(17) }],
  queued_imports: [{
    ...mine, id: 2801, import_setup_id: 2701, transaction_date: "2026-03-03", description: "Waiting", merchant: "Shop", amount: 9, transaction_type: "expense", hash: "waiting", status: "pending", source_batch_id: "one",
    suggested_category_id: 1201, target_account_id: 1301, target_credit_card_id: null, imported_transaction_id: null, csv_mapping_template_id: 2601, tag_ids: [1901], duplicate_review_exclusions: [2001], reviewed_by: ME, created_at: at(18),
  }],
  category_monthly_funding: [{ ...mine, id: 2901, category_id: 1201, month: "2026-03-01", target_amount: 40, funded_amount: 40, created_at: at(19) }],
  category_balance_audit: [{ ...mine, id: 3001, category_id: 1201, transaction_id: 2001, old_balance: 50, new_balance: 40, change_amount: -10, change_type: "transaction_create", created_at: at(20) }],
  account_balance_audit: [{ ...change, id: 3101, account_id: 1301, transaction_id: 2001, created_at: at(20) }],
  credit_card_balance_audit: [{ ...ours, id: 3201, credit_card_id: 1401, transaction_id: 2002, old_available_credit: 0, new_available_credit: 4, change_amount: 4, change_type: "manual_edit", created_at: at(20) }],
  loan_balance_audit: [{ ...change, id: 3301, loan_id: 1601, transaction_id: null, created_at: at(20) }],
  asset_value_audit: [{ ...ours, id: 3401, asset_id: 1501, old_value: 2900, new_value: 3000, change_amount: 100, change_type: "manual_edit", created_at: at(20) }],
  net_worth_snapshots: [{ budget_account_id: BUDGET, id: 3501, snapshot_date: "2026-03-01", net_worth: 2400, created_at: at(21) }],
  pending_checks: [{ ...mine, id: 3601, description: "Rent check", amount: 80, created_at: at(21) }],
  settings: [{ ...mine, id: 3701, key: "theme", value: "blue", created_at: at(21) }],
  user_feature_flags: [{ account_id: BUDGET, id: 3801, feature_name: "loans", enabled: true, created_at: at(21) }],
  notifications: [{ ...ours, id: 3901, notification_type_id: "made_up", title: "Hello", message: "There", sent_at: at(22), created_at: at(22) }],
  ai_conversations: [{ ...mine, id: CHAT, title: "A chat", messages: [], created_at: at(23) }],
  // Kept with the budget, but never in a backup.
  ai_reports: [{ conversation_id: CHAT, id: "44444444-4444-4444-8444-444444444444", title: "A report", definition: {}, created_at: at(23) }],
  envelope_pins: [{ category_id: 1202, user_id: ME, created_at: at(23) }],
});

/** The same budget later: something newer of nearly every kind, and a few edits. */
export function budgetNow(): Tables {
  const now = budgetThen();
  const add = (table: string, ...rows: Row[]) => now[table].push(...rows);
  now.accounts[0].balance = 75;
  now.accounts[1].name = "Emergency"; // Renamed since, so only its ID still says which it is.
  now.categories[0].current_balance = 15;
  now.transactions[0].description = "Lunch with Sam";
  add("goals", { ...mine, id: 1104, name: "Boat", target_amount: 80, goal_type: "account-linked", linked_account_id: 1303, created_at: at(41) });
  add("accounts", { ...mine, id: 1303, name: "Joint", account_type: "checking", balance: 5, linked_goal_id: 1104, created_at: at(40) });
  add("categories", { ...mine, id: 1204, name: "Pets", current_balance: 7, created_at: at(40) });
  add("credit_cards", { ...mine, id: 1402, name: "Red card", current_balance: 1, created_at: at(40) });
  add("non_cash_assets", { account_id: BUDGET, id: 1502, name: "Van", asset_type: "vehicle", current_value: 10, created_at: at(40) });
  add("loans", { ...mine, id: 1602, name: "Van loan", balance: 9, linked_non_cash_asset_id: 1502, created_at: at(40) });
  add("income_streams", { account_id: BUDGET, id: 1702, name: "Van rental", linked_non_cash_asset_id: 1502, created_at: at(40) });
  add("merchant_groups", { ...mine, id: 1802, display_name: "Vet", created_at: at(40) });
  add("merchant_mappings", { ...mine, id: 1812, merchant_group_id: 1802, pattern: "VET", normalized_pattern: "vet", created_at: at(40) });
  add("merchant_category_rules", { ...mine, id: 1822, merchant_group_id: 1802, category_id: 1204, created_at: at(40) });
  add("tags", { ...mine, id: 1902, name: "Dog", created_at: at(40) });
  add("tag_rules", { ...mine, id: 1912, tag_id: 1902, rule_type: "merchant", rule_value: "vet", created_at: at(40) });
  add("transactions", { ...ours, id: 2004, date: "2026-03-09", description: "Vet visit", total_amount: 7, transaction_type: "expense", account_id: 1303, credit_card_id: null, merchant_group_id: 1802, created_at: at(42) });
  add("transaction_splits", { id: 2105, transaction_id: 2004, category_id: 1204, amount: 7, created_at: at(42) });
  add("transaction_tags", { id: 2203, transaction_id: 2004, tag_id: 1902, split_id: 2105, created_at: at(42) }, { id: 2204, transaction_id: 2001, tag_id: 1902, split_id: null, created_at: at(42) });
  add("imported_transactions", { ...mine, id: 2302, import_date: at(42), source_file: "bank.csv", transaction_date: "2026-03-09", description: "Vet visit", amount: 7, original_data: "{}", hash: "vet", created_at: at(42) });
  add("imported_transaction_links", { id: 2312, imported_transaction_id: 2302, transaction_id: 2004 });
  add("recurring_transactions", { ...ours, id: 2402, merchant_name: "Vet", frequency: "yearly", transaction_type: "expense", category_id: 1204, credit_card_id: null, account_id: 1303, merchant_group_id: 1802, created_at: at(43) });
  add("recurring_transaction_matches", { id: 2412, recurring_transaction_id: 2402, transaction_id: 2004 });
  add("csv_import_templates", { ...mine, id: 2602, template_name: "Joint bank", fingerprint: "joint", column_count: 4, target_account_id: 1303, target_credit_card_id: null, created_at: at(43) });
  add("automatic_import_setups", { ...mine, id: 2702, source_type: "email", source_identifier: "joint", target_account_id: 1303, target_credit_card_id: null, csv_mapping_template_id: 2602, created_by: ME, created_at: at(43) });
  add("queued_imports", { ...now.queued_imports[0], id: 2802, import_setup_id: 2702, description: "Newer", hash: "newer", suggested_category_id: 1204, target_account_id: 1303, csv_mapping_template_id: 2602, tag_ids: [1902], duplicate_review_exclusions: [2004], created_at: at(44) });
  add("category_monthly_funding", { ...mine, id: 2902, category_id: 1204, month: "2026-03-01", target_amount: 7, funded_amount: 7, created_at: at(44) });
  add("category_balance_audit", { ...now.category_balance_audit[0], id: 3002, category_id: 1204, transaction_id: 2004, created_at: at(44) });
  add("account_balance_audit", { ...change, id: 3102, account_id: 1303, transaction_id: 2004, created_at: at(44) });
  add("credit_card_balance_audit", { ...now.credit_card_balance_audit[0], id: 3202, credit_card_id: 1402, transaction_id: null, created_at: at(44) });
  add("loan_balance_audit", { ...change, id: 3302, loan_id: 1602, transaction_id: null, created_at: at(44) });
  add("asset_value_audit", { ...now.asset_value_audit[0], id: 3402, asset_id: 1502, created_at: at(44) });
  add("ai_conversations", { ...mine, id: NEWER_CHAT, title: "Newer chat", messages: [], created_at: at(45) });
  add("ai_reports", { conversation_id: NEWER_CHAT, id: "55555555-5555-4555-8555-555555555555", title: "Newer report", definition: {}, created_at: at(45) });
  add("envelope_pins", { category_id: 1204, user_id: ME, created_at: at(45) });
  return now;
}
