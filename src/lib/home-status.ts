import { cents, money, ordinaryEnvelopes, type Funding } from "./new-look";
import { daysBetween } from "./recurring-charges/schedule";
import { shortDate } from "./recurring-charges/words";
import { monthlyFundingSuggestion } from "./payday-funding";
import type { DashboardActivity } from "./dashboard-activity";
import type { Account, Category, CreditCard } from "./types";

/** How the home page decides whether a budget is caught up. The rules are in docs/HOME.md. */

const quietAfterDays = 7;
const fundingDays = 5;

/** Accounts whose balance can't be right: the money that moved since it changed doesn't cancel out. */
export const accountsBehind = (accounts: Account[], cards: CreditCard[], { missed }: DashboardActivity) =>
  [
    ...accounts.map((account) => ({ key: `account-${account.id}`, account })),
    ...cards.map((account) => ({ key: `card-${account.id}`, account })),
  ]
    .filter(({ key, account }) => account.include_in_totals && Math.abs(missed[key] ?? 0) >= 100)
    .map(({ key, account }) => ({ key, name: account.name }));

export type StatusKey = "month" | "purchases" | "balances" | "envelopes" | "paycheck";
export interface StatusCheck {
  key: StatusKey;
  done: boolean;
  title: string;
  detail: string;
  href: string;
  action: string;
}

const count = (value: number, one: string, many = `${one}s`) => `${value} ${value === 1 ? one : many}`;
const listed = (names: string[]) =>
  names.length <= 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
export const monthName = (month: string) =>
  new Date(`${month.slice(0, 7)}-01T12:00:00`).toLocaleDateString("en-US", { month: "long" });

export function homeStatus({ accounts, cards, categories, funding, available, buffer, activity, today }: {
  accounts: Account[];
  cards: CreditCard[];
  categories: Category[];
  funding: { month: string; categories: Funding[] };
  available: number;
  buffer: number;
  activity: DashboardActivity;
  today: string;
}): { checks: StatusCheck[]; next: StatusCheck | null } {
  const month = monthName(today);
  const current = funding.month.slice(0, 7) === today.slice(0, 7);
  const plan = monthlyFundingSuggestion(categories, funding.categories, available, buffer);
  const funded = funding.categories.reduce((sum, row) => sum + cents(row.fundedAmount), 0) / 100;
  const early = Number(today.slice(8)) <= fundingDays;
  const toFund = current && available >= 0 && plan.amount > 0 && (early || funded <= 0);
  const { waiting, latestPurchase } = activity;
  const quiet = !latestPurchase || daysBetween(latestPurchase, today) > quietAfterDays;
  const behind = accountsBehind(accounts, cards, activity);
  const over = ordinaryEnvelopes(categories).filter((category) => cents(category.current_balance) < 0);
  const short = -over.reduce((sum, category) => sum + cents(category.current_balance), 0) / 100;

  const checks: StatusCheck[] = [
    {
      key: "purchases",
      done: !waiting && !quiet,
      title: waiting ? `${count(waiting, "transaction")} to review` : quiet ? "No recent purchases" : "Transactions are reviewed",
      detail: waiting
        ? "Your envelopes don’t include these yet."
        : latestPurchase ? `The latest one is from ${shortDate(latestPurchase)}.` : "Add or import what you’ve spent.",
      href: "/new/imports",
      action: waiting ? "Review" : "Import",
    },
    {
      key: "balances",
      done: !behind.length,
      title: behind.length ? `${count(behind.length, "balance")} ${behind.length === 1 ? "looks" : "look"} behind` : "Balances look current",
      detail: behind.length
        ? `${listed(behind.map(({ name }) => name))} ${behind.length === 1 ? "hasn’t" : "haven’t"} caught up with recent transactions.`
        : "They match the transactions you’ve recorded.",
      href: behind.length ? `/new/accounts?only=${behind.map(({ key }) => key).join(",")}` : "/new/accounts",
      action: "Update",
    },
    {
      key: "envelopes",
      done: !over.length,
      title: over.length ? `${count(over.length, "envelope")} over budget` : "No envelopes are over budget",
      detail: over.length ? `${listed(over.map(({ name }) => name))}. ${money(short)} to cover.` : "Every balance is at zero or above.",
      href: "/new/budget?filter=negative",
      action: "Cover",
    },
    {
      key: "month",
      done: !toFund,
      title: toFund ? (funded > 0 ? `Finish funding ${month}` : `Fund ${month}`) : funded > 0 ? `${month} is funded` : `Nothing to fund in ${month} right now`,
      detail: toFund
        ? `${money(plan.remaining)} to go, and you have ${money(Math.max(0, available))} available${plan.buffer > 0 ? ` plus ${money(plan.buffer)} from your buffer` : ""}.`
        : funded > 0 ? `${money(funded)} went into your envelopes.` : "This is ready when there’s money available.",
      href: "/new/payday",
      action: "Fund envelopes",
    },
  ];
  const left = checks.filter((check) => !check.done);
  const next = left.find(({ key }) => key === "month") ?? left[0] ?? null;
  if (!next && activity.paycheckDate && cents(available) > 0)
    return {
      checks,
      next: {
        key: "paycheck", done: false,
        title: "Allocate your paycheck",
        detail: `It looks like you were paid ${shortDate(activity.paycheckDate)}. ${money(available)} is ready to use.`,
        href: "/new/payday", action: "Allocate",
      },
    };
  return { checks, next };
}
