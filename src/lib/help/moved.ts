/**
 * Where each classic help page went. Old links and bookmarks still open something
 * useful for anyone who uses the new interface. Keep this after classic is retired.
 */
export const movedHelp: Record<string, string> = {
  "getting-started/welcome": "how-it-works",
  "getting-started/quick-start": "start-here",
  "getting-started/core-concepts": "how-it-works",
  "getting-started/first-budget": "start-here",
  "tutorials/first-budget": "start-here",
  "wizards/budget-setup": "start-here",
  "faq/getting-started": "start-here",
  "faq/general": "how-it-works",
  "faq/envelope-budgeting": "how-it-works",
  "faq/troubleshooting": "balance-looks-wrong",
  "faq/advanced": "plans-and-tools",
  "features/dashboard": "how-it-works",
  "features/accounts": "balance-looks-wrong",
  "features/non-cash-assets": "loans-and-property",
  "features/loans": "loans-and-property",
  "features/envelopes": "plan-your-month",
  "features/categories": "plan-your-month",
  "features/transactions": "fix-a-transaction",
  "features/money-movement": "got-paid",
  "features/csv-import": "import-transactions",
  "features/import-queue": "import-transactions",
  "tutorials/importing": "import-transactions",
  "features/merchants": "fix-a-transaction",
  "features/goals": "goals",
  "features/pending-checks": "pending-checks",
  "features/income-buffer": "irregular-income",
  "tutorials/irregular-income": "irregular-income",
  "wizards/income-buffer": "irregular-income",
  "features/retirement-planning": "reports",
  "features/reports": "reports",
  "features/ai-agents": "ai-agents",
  "budgets/second-budget": "second-budget",
  "budgets/rentals": "second-budget#rentals",
  "budgets/move-accounts": "move-accounts",
  "support/contact": "contact",
  "support/report-bug": "contact",
  "support/feature-request": "contact",
};

/** The classic page that best covers a new article, for somebody switching back while reading it. */
const classicHelp: Record<string, string> = {
  "start-here": "getting-started/quick-start",
  "how-it-works": "getting-started/core-concepts",
  "plan-your-month": "features/categories",
  overspent: "features/categories",
  "balance-looks-wrong": "features/accounts",
  "available-to-save": "faq/envelope-budgeting",
  "import-transactions": "features/csv-import",
  "irregular-income": "features/income-buffer",
  "plans-and-tools": "faq/advanced",
  "loans-and-property": "features/loans",
  reports: "features/reports",
  "fix-a-transaction": "features/transactions",
  "second-budget": "budgets/second-budget",
  contact: "support/contact",
};

const isHelp = (path: string) => path === "/help" || path.startsWith("/help/");

/** The new page for an old help link, keeping its section when the new article has one. */
export function newHelpPath(path: string): string | null {
  const [rest, section] = path.split("#");
  const base = rest.split("?")[0].replace(/\/+$/, "");
  if (!isHelp(base)) return null;
  const article = movedHelp[base.slice("/help/".length)];
  if (!article) return "/new/help";
  return `/new/help/${article}${section && !article.includes("#") ? `#${section}` : ""}`;
}

export function classicHelpPath(path: string): string | null {
  if (path !== "/new/help" && !path.startsWith("/new/help/")) return null;
  const slug = path.slice("/new/help/".length);
  const classic = classicHelp[slug] ?? Object.keys(movedHelp).find((old) => movedHelp[old] === slug);
  return classic ? `/help/${classic}` : "/help";
}

/** Help that opens on what somebody was just looking at. */
export const helpFrom = (pathname: string) =>
  pathname.startsWith("/new/") && !pathname.startsWith("/new/help") ? `/new/help?from=${encodeURIComponent(pathname)}` : "/new/help";
