/**
 * Plain names for the admin page. Recording doesn't depend on any of this: a page or
 * a save without a name here is still recorded, and still listed under a name made
 * from its address. Changing a name also changes how older records read.
 */
const pageNames: Record<string, string> = {
  "/new": "Home",
  "/new/budget": "Envelopes",
  "/new/budget/[id]": "One envelope",
  "/new/budget/manage": "Set up envelopes",
  "/new/budget/organize": "Arrange envelopes",
  "/new/accounts/[id]": "One account",
  "/new/accounts/manage": "Set up accounts",
  "/new/credit-cards/[id]": "One card",
  "/new/imports": "Import & review",
  "/new/imports/map-columns": "Match columns",
  "/new/imports/[batchId]": "Review an import",
  "/new/imports/history": "Bring in history",
  "/new/transactions/duplicates": "Duplicates",
  "/new/subscriptions/[id]": "One subscription",
  "/new/subscriptions/alerts": "Subscription alerts",
  "/new/subscriptions/alerts/[message]": "One subscription alert",
  "/new/tags/[id]": "One tag",
  "/new/tags/compare": "Compare tags",
  "/new/tags/rules": "Automatic tagging",
  "/new/reports/net-worth": "Net worth",
  "/new/plan": "Monthly plan",
  "/new/payday": "Allocate paycheck",
  "/new/goals": "Goals & buffer",
  "/new/loans/[id]": "One loan",
  "/new/investments/[id]": "One investment",
  "/new/assistant/reports/[id]": "One assistant report",
  "/new/setup": "First-time setup",
  "/new/settings/account": "Manage budgets",
  "/new/settings/account/move": "Move accounts",
  "/new/settings/account/move/[id]": "A finished move",
  "/new/unavailable": "A budget they can’t open",
  "/new/help/[article]": "One help article",
  "/new/help/contact": "Send us a message",
  "/dashboard": "Home (classic)",
  other: "Anything else",
};

const featureNames = {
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
  edit_tags: "Change tags or their rules",
  save_import: "Save a file to review",
  approve_import: "Approve imported purchases",
  bring_history: "Bring in history",
  assistant: "Ask the assistant",
  ai_envelope_picks: "Have AI pick envelopes",
  switch_budget: "Open another budget",
  edit_budget: "Add or change a budget",
  move_accounts: "Move accounts between budgets",
} as const;
type Feature = keyof typeof featureNames;

/** Which saves make up one tool. An empty name leaves out saves the app makes by itself, or already counts elsewhere. */
const saves: [RegExp, Feature | ""][] = [
  [/^POST \/api\/transfers\/envelopes$/, "move_money"],
  [/^POST \/api\/allocations\/(batch|manual)$/, "fund_envelopes"],
  [/^\w+ \/api\/income-buffer\//, "use_buffer"],
  [/^\w+ \/api\/categories(\/|$)/, "edit_envelope"],
  [/^POST \/api\/(transactions|import)\/duplicate-review$/, "review_duplicates"],
  [/^POST \/api\/transactions\/(delete|merge)-duplicates$/, "review_duplicates"],
  [/^POST \/api\/transactions$/, "add_transaction"],
  [/^\w+ \/api\/transactions\//, "edit_transaction"],
  [/^\w+ \/api\/(accounts|credit-cards)(\/|$)/, "edit_account"],
  [/^\w+ \/api\/loans(\/|$)/, "edit_loan"],
  [/^\w+ \/api\/non-cash-assets(\/|$)/, "edit_investment"],
  [/^\w+ \/api\/goals(\/|$)/, "edit_goal"],
  [/^\w+ \/api\/income-streams(\/|$)/, "edit_income"],
  [/^\w+ \/api\/pending-checks(\/|$)/, "edit_pending_check"],
  [/^\w+ \/api\/new\/subscriptions$/, "edit_subscriptions"],
  [/^\w+ \/api\/new\/tags$/, "edit_tags"],
  [/^POST \/api\/import\/queue-manual$/, "save_import"],
  [/^POST \/api\/(automatic-imports\/queue\/approve-batch|import\/transactions)$/, "approve_import"],
  [/^POST \/api\/import\/history$/, "bring_history"],
  [/^POST \/api\/budget-accounts\/switch$/, "switch_budget"],
  [/^\w+ \/api\/budget-accounts(\/default|\/\[id\](\/restore)?)?$/, "edit_budget"],
  [/^POST \/api\/budget-accounts\/(move|moves\/\[id\]\/undo)$/, "move_accounts"],
  [/^POST \/api\/(budget-accounts\/move\/preview|backups\/check)$/, ""],
  [/^\w+ \/api\/(ai|setup|settings$|push|merchant-group-mappings|import\/(ai-|check|get|process)|subscription\/sync)/, ""],
];

/** The report's names for every address the app can save to today. */
export function saveNames(sends: string[]) {
  const names: Record<string, string> = {};
  for (const address of sends) for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const save = `${method} ${address}`, name = saves.find(([pattern]) => pattern.test(save))?.[1];
    if (name !== undefined) names[save] = name;
  }
  return names;
}

/** Things people start, and what counts as finishing. Each is written the way the database sees it: event, kind, address. */
export const flows = [
  { key: "import", starts: ["/new/imports", "/imports", "/import"].map((page) => `field_used file ${page}`), ends: ["saved POST /api/import/queue-manual"] },
  { key: "review", starts: ["page_opened /new/imports/[batchId]"], ends: ["saved POST /api/automatic-imports/queue/approve-batch", "saved POST /api/import/transactions"] },
  { key: "fund", starts: ["page_opened /new/payday"], ends: ["saved POST /api/allocations/batch"] },
];

const readable = (address: string) => {
  const steps = address.split("/").filter(Boolean).map((step) => step.startsWith("[") ? "one item" : step.replaceAll("-", " "));
  const text = steps.join(", ") || "home";
  return text[0].toUpperCase() + text.slice(1);
};

export function pageLabel(page: string) {
  if (pageNames[page]) return pageNames[page];
  if (/^\/(new|help|notifications)(\/|$)/.test(page)) return readable(page.replace(/^\/new/, ""));
  return page.startsWith("/") ? `${readable(page)} (classic)` : page;
}

const verbs: Record<string, string> = { GET: "Load", POST: "Save", PUT: "Change", PATCH: "Change", DELETE: "Delete" };

/** "POST /api/tag-rules" becomes "Save: tag rules" until someone names it. */
export function featureLabel(feature: string) {
  if (feature in featureNames) return featureNames[feature as Feature];
  const [method, address = ""] = feature.split(" ");
  return address ? `${verbs[method] ?? method}: ${readable(address.replace(/^\/api/, "")).toLowerCase()}` : feature;
}

export const namedFeatures = Object.keys(featureNames);
