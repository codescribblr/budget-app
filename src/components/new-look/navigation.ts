import {
  ArrowDownToLine,
  Banknote,
  ChartLine,
  ChartNoAxesCombined,
  HandCoins,
  Home,
  Landmark,
  Mail,
  Palmtree,
  ReceiptText,
  Repeat,
  Scale,
  Sparkles,
  Tag,
  Target,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Feature } from "@/contexts/FeatureContext";
import type { FeatureName } from "@/lib/feature-flags";

export interface Destination {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Other words somebody might look for it by, like what the classic look calls it. */
  keywords: string;
  /** A previous page name that should still match as closely as the current name. */
  alias?: string;
  /** Budget tools it belongs to. It's there when any of them is on. */
  needs?: readonly FeatureName[];
  /** Pages that belong to it but live at another address. It's highlighted there too. */
  covers?: readonly string[];
}

export interface DestinationGroup {
  label?: string;
  links: readonly Destination[];
}

/** The main menu, in order. To add a page, add a line to its group. docs/NEW_LOOK_NAVIGATION.md says what goes where. */
export const navigationGroups: readonly DestinationGroup[] = [
  { links: [
    { href: "/new", label: "Home", icon: Home, keywords: "dashboard overview available to save caught up" },
  ] },
  { label: "Everyday", links: [
    { href: "/new/budget", label: "Envelopes", icon: Mail, alias: "Monthly plan", keywords: "budgets categories money left move transfer cover monthly plan amounts targets spending suggestions" },
    { href: "/new/transactions", label: "Transactions", icon: ReceiptText, keywords: "spending purchases expenses history merchants stores" },
    { href: "/new/imports", label: "Import & review", icon: ArrowDownToLine, keywords: "upload csv file bank statement queue categorize" },
    { href: "/new/subscriptions", label: "Subscriptions", icon: Repeat, keywords: "bills recurring transactions upcoming due", needs: ["recurring_transactions"] },
  ] },
  { label: "What you have and owe", links: [
    { href: "/new/accounts", label: "Accounts", icon: Landmark, keywords: "cash bank credit cards balances update", covers: ["/new/credit-cards", "/new/pending-checks"] },
    { href: "/new/loans", label: "Loans", icon: HandCoins, keywords: "debt mortgage car student payoff liabilities", needs: ["loans"] },
    { href: "/new/investments", label: "Investments & assets", icon: ChartLine, keywords: "non-cash property real estate vehicles retirement 401k ira stocks", needs: ["non_cash_assets"] },
  ] },
  { label: "Planning", links: [
    { href: "/new/income", label: "Income", icon: Banknote, keywords: "pay salary paycheck sources taxes" },
    { href: "/new/payday", label: "Allocate paycheck", icon: Wallet, keywords: "payday money movement fund envelopes assign distribute" },
    { href: "/new/goals", label: "Goals & buffer", icon: Target, keywords: "savings debt payoff targets income", needs: ["goals", "income_buffer"] },
    { href: "/new/retirement", label: "Retirement", icon: Palmtree, keywords: "planning forecast social security rmd future", needs: ["retirement_planning"] },
  ] },
  { label: "Insights", links: [
    { href: "/new/reports", label: "Reports", icon: ChartNoAxesCombined, keywords: "spending review charts category merchants analysis" },
    { href: "/new/reports/net-worth", label: "Net worth", icon: Scale, keywords: "assets debts history total", needs: ["retirement_planning"] },
    { href: "/new/tags", label: "Tags", icon: Tag, keywords: "labels trips vacations projects events cost reports manage rename merge delete", needs: ["tags"] },
    { href: "/new/assistant", label: "Assistant", icon: Sparkles, keywords: "ai chat ask questions", needs: ["ai_chat"] },
  ] },
];

/** Everything in the main menu. Search lists these too. */
export const navigation = navigationGroups.flatMap(({ links }) => links);

/** The menu item a page belongs to. The longest address wins, so a report with its own item isn't taken for Reports. */
export function findDestination(links: readonly Destination[], pathname: string) {
  let found: Destination | undefined, longest = 0;
  for (const link of links) {
    for (const path of [link.href, ...(link.covers ?? [])]) {
      const inside = pathname === path || (path !== "/new" && pathname.startsWith(`${path}/`));
      if (inside && path.length > longest) { found = link; longest = path.length; }
    }
  }
  return found;
}

/** Whether this budget uses any of these tools. Nothing needed means it's always there. */
export function hasTool(needs: readonly FeatureName[] | undefined, { features, hasPremium }: { features: readonly Pick<Feature, "key" | "enabled" | "requiresPremium">[]; hasPremium: boolean }) {
  return !needs || features.some(({ key, enabled, requiresPremium }) => needs.includes(key) && enabled && (hasPremium || !requiresPremium));
}
