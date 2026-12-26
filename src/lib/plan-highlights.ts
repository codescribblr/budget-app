// Shared by the public pricing cards, subscription settings and upgrade prompts.
export const freeHighlights = [
  "Plan each paycheck across unlimited envelopes",
  "Track bank accounts and credit cards together",
  "Share a budget with view or edit access",
  "Import CSV, Excel, PDF, QuickBooks and Quicken files",
  "Split purchases and catch possible duplicates",
  "See spending by envelope, merchant or tag",
];

export const premiumHighlights = [
  "Get a funding plan based on your priorities",
  "Set income aside to cover leaner months",
  "Bring in bank transactions for review automatically",
  "Spot recurring bills and subscriptions",
  "Ask AI about spending and get category suggestions",
  "Track savings, debt payoff and net worth",
];

export const premiumSignup = {
  pathname: "/signup",
  query: { plan: "premium", redirectTo: "/settings/subscription?checkout=premium" },
};
