/**
 * Every page and tool the app may record, and the only words it may record.
 * The server refuses anything else, so an amount, a name or something typed has
 * no way in. docs/USAGE_TRACKING.md explains the rest.
 *
 * Adding one here is enough. The database doesn't need to change.
 */
export const pageLabels = {
  home: "Home",
  envelopes: "Envelopes",
  envelope: "One envelope",
  envelope_setup: "Set up envelopes",
  envelope_order: "Arrange envelopes",
  accounts: "Accounts",
  account: "One account or card",
  account_setup: "Set up accounts",
  imports: "Import & review",
  import_columns: "Match columns",
  import_review: "Review an import",
  import_history: "Bring in history",
  transactions: "Transactions",
  duplicates: "Duplicates",
  subscriptions: "Subscriptions",
  subscription_alerts: "Subscription alerts",
  reports: "Reports",
  net_worth: "Net worth",
  plan: "Monthly plan",
  income: "Income",
  payday: "Allocate paycheck",
  goals: "Goals & buffer",
  loans: "Loans",
  investments: "Investments",
  pending_checks: "Pending checks",
  assistant: "Assistant",
  checkin_done: "Check-in finished",
  setup: "First-time setup",
  settings: "Settings",
  help: "Help",
  notifications: "Notifications",
  classic: "Classic interface",
  other: "Anything else",
} as const;

export const featureLabels = {
  move_money: "Move money between envelopes",
  edit_envelope: "Add or change an envelope",
  fund_envelopes: "Put money in envelopes",
  use_buffer: "Use the income buffer",
  add_transaction: "Add a transaction",
  edit_transaction: "Change a transaction",
  review_duplicates: "Settle a duplicate",
  edit_account: "Update an account or card",
  edit_loan: "Add or change a loan",
  edit_investment: "Add or change an investment",
  edit_goal: "Add or change a goal",
  edit_income: "Add or change income",
  edit_pending_check: "Add or change a pending check",
  edit_subscriptions: "Change subscriptions or their alerts",
  choose_import_file: "Choose a file to import",
  save_import: "Save a file to review",
  approve_import: "Approve imported purchases",
  bring_history: "Bring in history",
} as const;

export type UsagePage = keyof typeof pageLabels;
export type UsageFeature = keyof typeof featureLabels;
export const usagePages = Object.keys(pageLabels) as [UsagePage, ...UsagePage[]];
export const usageFeatures = Object.keys(featureLabels) as [UsageFeature, ...UsageFeature[]];

export type UsageEvent =
  | { event: "page_opened"; page: UsagePage }
  | { event: "envelope_opened"; page: UsagePage; envelope: number }
  | { event: "feature_used"; page: UsagePage; feature: UsageFeature };

const pagePaths: [RegExp, UsagePage][] = [
  [/^\/new$/, "home"],
  [/^\/new\/budget$/, "envelopes"],
  [/^\/new\/budget\/manage$/, "envelope_setup"],
  [/^\/new\/budget\/organize$/, "envelope_order"],
  [/^\/new\/budget\/[^/]+$/, "envelope"],
  [/^\/new\/accounts$/, "accounts"],
  [/^\/new\/accounts\/manage$/, "account_setup"],
  [/^\/new\/(accounts|credit-cards)\/[^/]+$/, "account"],
  [/^\/new\/imports$/, "imports"],
  [/^\/new\/imports\/map-columns$/, "import_columns"],
  [/^\/new\/imports\/history$/, "import_history"],
  [/^\/new\/imports\/[^/]+$/, "import_review"],
  [/^\/new\/transactions$/, "transactions"],
  [/^\/new\/transactions\/duplicates$/, "duplicates"],
  [/^\/new\/subscriptions\/alerts(\/|$)/, "subscription_alerts"],
  [/^\/new\/subscriptions(\/|$)/, "subscriptions"],
  [/^\/new\/reports$/, "reports"],
  [/^\/new\/reports\/net-worth$/, "net_worth"],
  [/^\/new\/plan$/, "plan"],
  [/^\/new\/income$/, "income"],
  [/^\/new\/payday$/, "payday"],
  [/^\/new\/goals$/, "goals"],
  [/^\/new\/loans(\/|$)/, "loans"],
  [/^\/new\/investments(\/|$)/, "investments"],
  [/^\/new\/pending-checks$/, "pending_checks"],
  [/^\/new\/assistant(\/|$)/, "assistant"],
  [/^\/new\/check-in\/complete$/, "checkin_done"],
  [/^\/new\/setup$/, "setup"],
  [/^\/new\/settings(\/|$)/, "settings"],
  // Both interfaces share these two.
  [/^\/help(\/|$)/, "help"],
  [/^\/notifications(\/|$)/, "notifications"],
];

/** The page's name, never its address. An address can hold a search or a filter. */
export function usagePage(path: string): UsagePage {
  const clean = path.replace(/\/+$/, "");
  return pagePaths.find(([pattern]) => pattern.test(clean))?.[1] ?? (/^\/new(\/|$)/.test(clean) ? "other" : "classic");
}

/** The envelope on screen, on its own page or in the panel over a list. */
export function usageEnvelope(path: string, search: string): number | null {
  const id = path.match(/^\/new\/budget\/(\d{1,15})\/?$/)?.[1]
    ?? (/^\/new(\/budget)?\/?$/.test(path) ? new URLSearchParams(search).get("envelope")?.match(/^\d{1,15}$/)?.[0] : undefined);
  return Number(id) || null;
}

const saves: [RegExp, UsageFeature][] = [
  [/^POST \/api\/transfers\/envelopes$/, "move_money"],
  [/^POST \/api\/allocations\/batch$/, "fund_envelopes"],
  [/^\w+ \/api\/income-buffer(\/|$)/, "use_buffer"],
  [/^\w+ \/api\/categories(\/|$)/, "edit_envelope"],
  [/^POST \/api\/transactions\/duplicate-review$/, "review_duplicates"],
  [/^POST \/api\/import\/duplicate-review$/, "review_duplicates"],
  [/^POST \/api\/transactions$/, "add_transaction"],
  [/^\w+ \/api\/transactions\//, "edit_transaction"],
  [/^\w+ \/api\/(accounts|credit-cards)(\/|$)/, "edit_account"],
  [/^\w+ \/api\/loans(\/|$)/, "edit_loan"],
  [/^\w+ \/api\/non-cash-assets(\/|$)/, "edit_investment"],
  [/^\w+ \/api\/goals(\/|$)/, "edit_goal"],
  [/^\w+ \/api\/income-streams(\/|$)/, "edit_income"],
  [/^\w+ \/api\/pending-checks(\/|$)/, "edit_pending_check"],
  [/^POST \/api\/new\/subscriptions$/, "edit_subscriptions"],
];

/** Which tool a save belongs to, from where it was sent. Never from what was in it. */
export function usageFeature(url: string, method: string): UsageFeature | null {
  const sent = `${method.toUpperCase()} ${url.split(/[?#]/)[0]}`;
  return saves.find(([pattern]) => pattern.test(sent))?.[1] ?? null;
}
