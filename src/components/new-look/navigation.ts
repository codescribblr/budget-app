import {
  ArrowDownToLine,
  Banknote,
  ChartNoAxesCombined,
  Home,
  Inbox,
  Landmark,
  Mail,
  Palmtree,
  ReceiptText,
  Repeat,
  Sparkles,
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
}

/** The main menu, in order. Search lists these too. */
export const navigation: readonly Destination[] = [
  { href: "/new", label: "Home", icon: Home, keywords: "dashboard overview available to save caught up" },
  { href: "/new/budget", label: "Envelopes", icon: Mail, alias: "Monthly plan", keywords: "budgets categories money left move transfer cover monthly plan amounts targets spending suggestions" },
  { href: "/new/accounts", label: "Accounts", icon: Landmark, keywords: "cash bank credit cards balances update" },
  { href: "/new/imports", label: "Import & review", icon: ArrowDownToLine, keywords: "upload csv file bank statement queue categorize" },
  { href: "/new/transactions", label: "Transactions", icon: ReceiptText, keywords: "spending purchases expenses history merchants stores" },
  { href: "/new/subscriptions", label: "Subscriptions", icon: Repeat, keywords: "bills recurring transactions upcoming due", needs: ["recurring_transactions"] },
  { href: "/new/reports", label: "Reports", icon: ChartNoAxesCombined, keywords: "spending review charts category merchants analysis" },
  { href: "/new/income", label: "Income", icon: Banknote, keywords: "pay salary paycheck sources taxes" },
  { href: "/new/payday", label: "Allocate paycheck", icon: Wallet, keywords: "payday money movement fund envelopes assign distribute" },
  { href: "/new/goals", label: "Goals & buffer", icon: Target, keywords: "savings debt payoff targets income", needs: ["goals", "income_buffer"] },
  { href: "/new/retirement", label: "Retirement", icon: Palmtree, keywords: "planning forecast social security rmd future", needs: ["retirement_planning"] },
  { href: "/new/notifications", label: "Notifications", icon: Inbox, keywords: "all notifications inbox alerts messages archived unread reminders" },
  { href: "/new/assistant", label: "Assistant", icon: Sparkles, keywords: "ai chat ask questions", needs: ["ai_chat"] },
];

/** Whether this budget uses any of these tools. Nothing needed means it's always there. */
export function hasTool(needs: readonly FeatureName[] | undefined, { features, hasPremium }: { features: readonly Pick<Feature, "key" | "enabled" | "requiresPremium">[]; hasPremium: boolean }) {
  return !needs || features.some(({ key, enabled, requiresPremium }) => needs.includes(key) && enabled && (hasPremium || !requiresPremium));
}
