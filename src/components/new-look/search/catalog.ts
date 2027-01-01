import {
  ArrowLeftRight,
  Bell,
  ChartLine,
  CircleHelp,
  ClipboardCheck,
  ClockArrowUp,
  Compass,
  Copy,
  CreditCard,
  Goal,
  HandCoins,
  History,
  Inbox,
  Landmark,
  ListOrdered,
  Mail,
  Mails,
  Palmtree,
  Plus,
  Settings,
  SlidersHorizontal,
  Tag,
  Tags,
  TrendingUp,
  Umbrella,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import { helpPages } from "@/lib/help-pages";
import type { Destination } from "../navigation";
import { settingsHref, settingsSections } from "../settings/catalog";

export const searchGroups = {
  action: "Quick actions",
  page: "Pages",
  envelope: "Envelopes",
  account: "Accounts",
  goal: "Goals",
  subscription: "Subscriptions & bills",
  tag: "Tags",
  setting: "Settings",
  budget: "Open another budget",
  help: "Help",
} as const;
export type SearchGroup = keyof typeof searchGroups;

export interface SearchEntry {
  /** Unique across everything, because two things can share a name. */
  id: string;
  group: SearchGroup;
  label: string;
  icon: LucideIcon;
  keywords?: string;
  alias?: string;
  /** A short note beside it, like a balance. It isn't searched. */
  detail?: string;
  href?: string;
  run?: () => void;
}

/** Pages that aren't in the main menu. */
export const morePages: readonly Destination[] = [
  { href: "/new/budget/manage", label: "Manage envelopes", icon: SlidersHorizontal, keywords: "envelope setup add rename edit categories system monthly amount" },
  { href: "/new/budget/organize", label: "Organize envelopes", icon: ListOrdered, keywords: "order sort reorder archive restore delete categories" },
  { href: "/new/accounts/manage", label: "Manage accounts", icon: Landmark, keywords: "account setup add edit bank credit cards include" },
  { href: "/new/pending-checks", label: "Pending checks & deposits", icon: ClockArrowUp, keywords: "outstanding uncleared" },
  { href: "/new/goals#income-buffer", label: "Income buffer", icon: Umbrella, keywords: "irregular variable income smooth", needs: ["income_buffer"] },
  { href: "/new/reports?view=trends", label: "Spending trends", icon: TrendingUp, keywords: "reports analytics spending over time more expensive increase compare year merchants", needs: ["advanced_reporting"] },
  { href: "/new/reports?view=plan", label: "Plan check", icon: ClipboardCheck, keywords: "report plan vs. spending over budget compare monthly average suggestions", needs: ["advanced_reporting"] },
  { href: "/new/reports?view=envelope", label: "Envelope spending report", icon: Mails, keywords: "category report typical merchant breakdown average largest purchase", needs: ["advanced_reporting"] },
  { href: "/new/transactions/duplicates", label: "Find duplicates", icon: Copy, keywords: "duplicate transactions cleanup merge" },
  { href: "/new/imports/history", label: "Bring over your history", icon: History, keywords: "import another app ynab mint monarch everydollar goodbudget quicken switch" },
  { href: "/new/subscriptions/alerts", label: "Subscription alerts", icon: Bell, keywords: "bills reminders price increase email", needs: ["recurring_transactions"] },
  { href: "/new/tags/compare", label: "Compare tags", icon: Tags, keywords: "trips projects side by side difference report", needs: ["tags"] },
  { href: "/new/tags/rules", label: "Automatic tagging", icon: WandSparkles, keywords: "tag rules add tags automatically", needs: ["tags"] },
  { href: "/new/notifications", label: "Notifications", icon: Inbox, keywords: "all notifications inbox alerts messages archived unread reminders" },
  { href: "/new/settings/account/move", label: "Move accounts to another budget", icon: ArrowLeftRight, keywords: "transfer split second budget" },
  { href: "/new/settings", label: "Settings", icon: Settings, keywords: "preferences options" },
  { href: "/help", label: "Help & guides", icon: CircleHelp, keywords: "support faq tutorials center" },
];

/** Tools the new look doesn't have yet. These open in the classic look. */
export const classicPages: readonly Destination[] = [
  { href: "/reports/retirement-planning", label: "Retirement forecast", icon: Palmtree, keywords: "planning social security rmd future", needs: ["retirement_planning"] },
];

/** Each opens a form that's ready to fill in. Only somebody who can edit the budget sees them. */
export const quickActions: readonly (Destination & { /** Offered before anything is typed. */ first?: boolean })[] = [
  { href: "/new/transactions?action=new", label: "Add transaction", icon: Plus, keywords: "new record purchase expense spending", first: true },
  { href: "/new/budget?action=new", label: "Add envelope", icon: Mail, keywords: "new create category budget", first: true },
  { href: "/new/goals?goal=new", label: "Add goal", icon: Goal, keywords: "new create savings debt", needs: ["goals"], first: true },
  { href: "/new/accounts/manage?action=account", label: "Add account", icon: Landmark, keywords: "new create bank checking savings cash" },
  { href: "/new/accounts/manage?action=card", label: "Add credit card", icon: CreditCard, keywords: "new create account" },
  { href: "/new/pending-checks?action=new", label: "Add pending check or deposit", icon: ClockArrowUp, keywords: "new create item" },
  { href: "/new/income?action=new", label: "Add income source", icon: Plus, keywords: "new create pay salary job" },
  { href: "/new/tags?action=new", label: "Add tag", icon: Tag, keywords: "new create label trip project", needs: ["tags"] },
  { href: "/new/loans?action=new", label: "Add loan", icon: HandCoins, keywords: "new create debt mortgage", needs: ["loans"] },
  { href: "/new/investments?action=new", label: "Add investment or asset", icon: ChartLine, keywords: "new create property house vehicle car", needs: ["non_cash_assets"] },
];

export const tourAction: Destination = { href: "/new?tour=show", label: "Take the tour", icon: Compass, keywords: "guide walkthrough learn" };

const entry = (group: SearchGroup, detail?: string) => ({ href, label, icon, keywords, alias }: Destination): SearchEntry => ({ id: `${group}:${href}`, group, href, label, icon, keywords, alias, detail });
export const pageEntry = entry("page");
export const classicEntry = entry("page", "Classic look");
export const actionEntry = entry("action");

/** The settings page keeps this list, so a new setting is found here the day it's added. */
export const settingEntries: readonly SearchEntry[] = settingsSections
  // It only leads to the page that finds them, which is already listed.
  .filter(({ id }) => id !== "duplicates")
  .map(({ id, title, description, keywords, icon }) => ({ id: `setting:${id}`, group: "setting", label: title, icon, keywords: `${keywords} ${description}`, href: settingsHref(id) }));

export const helpEntries: readonly SearchEntry[] = helpPages.map(({ title, href, category, keywords }) => ({
  id: `help:${href}`, group: "help", label: title, icon: CircleHelp, keywords: keywords.join(" "), detail: category, href,
}));
