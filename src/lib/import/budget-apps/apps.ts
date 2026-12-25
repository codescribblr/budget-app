/** Budgeting apps people move from, and how to get their data out. Shared by sign-up, imports and help. */
export type AppId = "ynab" | "everydollar" | "goodbudget" | "monarch" | "rocket" | "copilot" | "simplifi" | "quicken" | "tiller" | "actual" | "empower" | "mint" | "other";
export interface BudgetApp {
  id: AppId;
  name: string;
  /** What to do in the other app, one action per line. */
  steps: string[];
  /** What its file holds beyond transactions. */
  brings: string;
  /** What its file leaves out, so nobody is surprised later. */
  missing: string[];
}
export const budgetApps: BudgetApp[] = [
  { id: "ynab", name: "YNAB", brings: "Categories, balances and every transaction",
    steps: ["Open YNAB on a computer. The phone app can’t export.", "Click the icon beside your plan’s name, at the top left.", "Choose Export Plan, then add the file it downloads here."],
    missing: ["Targets", "Category notes", "Scheduled transactions"] },
  { id: "everydollar", name: "EveryDollar", brings: "Planned amounts and tracked transactions",
    steps: ["Sign in on EveryDollar’s website. Exporting needs their paid plan.", "Scroll to the bottom of a month and click Download CSV.", "Download both choices, the budget and the transactions. Each file covers one month, so three to six months works best."],
    missing: ["Account balances", "Transactions you never assigned to a budget item"] },
  { id: "goodbudget", name: "Goodbudget", brings: "Envelopes and transactions",
    steps: ["Sign in on Goodbudget’s website.", "Open your transactions and click Export CSV above the list.", "Add that file here."],
    missing: ["The amount you planned for each envelope", "Envelope and account balances"] },
  { id: "monarch", name: "Monarch", brings: "Categories, tags and transactions",
    steps: ["Open Monarch on a computer.", "Go to Settings, then Data, and download your transactions.", "Add that file here. If you also download account balances, add both."],
    missing: ["Budget amounts", "Goals"] },
  { id: "rocket", name: "Rocket Money", brings: "Categories and transactions",
    steps: ["Sign in on Rocket Money’s website and open Transactions.", "Choose Export. They’ll email you a link.", "Open the link on a computer, then add the file here."],
    missing: ["Budget amounts", "Account balances"] },
  { id: "copilot", name: "Copilot", brings: "Categories, tags and transactions",
    steps: ["Open Copilot’s Settings.", "Under Account, choose Export your transactions.", "Save the file, then add it here."],
    missing: ["Budget amounts", "Account balances"] },
  { id: "simplifi", name: "Quicken Simplifi", brings: "Categories, tags and transactions",
    steps: ["Open Simplifi on a computer and go to Transactions.", "Turn on “Show split transactions”, or split purchases are left out.", "Export the list, then add the file here."],
    missing: ["Spending plan amounts", "Savings goals"] },
  { id: "quicken", name: "Quicken", brings: "Accounts, categories and transactions",
    steps: ["In Quicken for Windows, choose File, then File Export, then QIF File.", "Pick your spending accounts and a date range.", "Add that file here."],
    missing: ["Budget amounts", "Scheduled bills"] },
  { id: "tiller", name: "Tiller", brings: "Categories, budget amounts and transactions",
    steps: ["Open your Tiller sheet.", "Choose File, then Download, then Microsoft Excel.", "Add that file here."],
    missing: ["Formulas and custom sheets"] },
  { id: "actual", name: "Actual Budget", brings: "Categories and transactions",
    steps: ["Open All accounts in Actual.", "Open the menu at the top right and choose Export.", "Add the CSV here. The full backup file can’t be read."],
    missing: ["Budgeted amounts", "Rules and schedules"] },
  { id: "empower", name: "Empower", brings: "Categories, tags and transactions",
    steps: ["Open Empower on a computer and go to Transactions.", "Choose a date range and click CSV.", "Add that file here."],
    missing: ["Budget amounts", "Investments"] },
  { id: "mint", name: "Mint", brings: "Categories, labels and transactions",
    steps: ["Mint has closed, so this needs a file you saved earlier.", "Look in your downloads for transactions.csv.", "Add that file here."],
    missing: ["Budget amounts", "Goals"] },
  { id: "other", name: "Another app or a spreadsheet", brings: "Whatever columns it has",
    steps: ["Look for Export or Download in the app’s settings or transaction list.", "Choose CSV or Excel. We need a date, an amount and a category for each transaction.", "A plain list of categories and amounts works too."],
    missing: [] },
];
export const findApp = (id: string | null | undefined) => budgetApps.find((app) => app.id === id) ?? null;
/** For a sentence: "your YNAB budget", "your old budget". */
export const appName = (id: AppId) => id === "other" ? "old" : findApp(id)!.name;
export const budgetFileTypes = ".zip,.csv,.tsv,.txt,.xlsx,.xls,.qif,text/csv,text/plain,text/tab-separated-values,application/zip,application/x-zip-compressed,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
