import { subMonths } from "date-fns";
import type { Account, CreditCard, Loan, NonCashAsset } from "@/lib/types";
import { computePercentChange, findBaselineSnapshotNearDaysAgo, type NetWorthBreakdown } from "@/lib/net-worth";
import type { BudgetColor } from "@/lib/budget-colors";
import { getCreditCardBalanceOwed } from "@/lib/credit-card-balance";
import { localDate } from "@/lib/new-look";
import type { Lookalike } from "@/lib/same-account";
import { movedNames, namesOf, type PastMove } from "@/lib/account-moves";

const round = (n: number) => Math.round(n * 100) / 100 || 0;

export interface WorthSnapshot {
  snapshot_date: string;
  net_worth: number;
  total_accounts: number;
  total_assets: number;
  total_credit_cards: number;
  total_loans: number;
}
export type WorthGroup = "cash" | "assets" | "cards" | "loans";
export interface WorthItem {
  id: number;
  name: string;
  group: WorthGroup;
  value: number;
  included: boolean;
  updatedAt: string;
  /** Set where several budgets are added up. */
  budget?: { id: number; name: string };
}
export interface WorthSummary {
  current: NetWorthBreakdown;
  change30Days: {
    amount: number;
    percent: number | null;
    baselineDate: string;
    baselineNetWorth: number;
  } | null;
  snapshotCount: number;
}
export interface WorthReport extends WorthSummary {
  items: WorthItem[];
  snapshots: WorthSnapshot[];
}
export function worthItems(
  accounts: Pick<
    Account,
    "id" | "name" | "balance" | "include_in_totals" | "updated_at"
  >[],
  cards: Pick<
    CreditCard,
    | "id"
    | "name"
    | "current_balance"
    | "credit_limit"
    | "available_credit"
    | "updated_at"
  >[],
  loans: Pick<
    Loan,
    "id" | "name" | "balance" | "include_in_net_worth" | "updated_at"
  >[],
  assets: Pick<NonCashAsset, "id" | "name" | "current_value" | "updated_at">[],
): WorthItem[] {
  return [
    ...accounts.map((a) => ({
      id: a.id,
      name: a.name,
      group: "cash" as const,
      value: Number(a.balance),
      included: a.include_in_totals === true,
      updatedAt: a.updated_at,
    })),
    ...assets.map((a) => ({
      id: a.id,
      name: a.name,
      group: "assets" as const,
      value: Number(a.current_value),
      included: true,
      updatedAt: a.updated_at,
    })),
    ...cards.map((a) => ({
      id: a.id,
      name: a.name,
      group: "cards" as const,
      value: getCreditCardBalanceOwed(a),
      included: true,
      updatedAt: a.updated_at,
    })),
    ...loans.map((a) => ({
      id: a.id,
      name: a.name,
      group: "loans" as const,
      value: Number(a.balance),
      included: a.include_in_net_worth === true,
      updatedAt: a.updated_at,
    })),
  ];
}
export interface WorthBudget {
  id: number;
  name: string;
  color: BudgetColor;
  /** Whether this person counts it in their net worth. */
  counts: boolean;
}
/** What Home needs: the total, and what each counted budget adds to it. */
export interface AllWorthSummary {
  all: WorthSummary;
  budgets: (WorthBudget & { netWorth: number })[];
  /** Every budget this person can open, counted or not. */
  budgetCount: number;
}
/** Accounts that went into or out of a budget. Its net worth changes that day, though nobody gained or lost anything. */
export interface WorthMove { id: string; at: string; names: string; into: boolean; other: string; amount: number }
export function worthMoves(moves: PastMove[], budget: number): WorthMove[] {
  return moves.flatMap(({ id, movedAt, undoneAt, result }) => {
    const into = result.to.id === budget, side = into ? result.to : result.from.id === budget ? result.from : null;
    const amount = side && !undoneAt ? round(side.after.netWorth - side.before.netWorth) : 0;
    return amount ? [{ id, at: movedAt, names: namesOf(movedNames(result)), into, other: (into ? result.from : result.to).name, amount }] : [];
  });
}
/** Between two budgets that are added up here, a move takes from one what it gives to the other. */
export const movesThatShow = (budgets: Pick<BudgetWorth, "moves">[]): WorthMove[] => {
  const all = budgets.flatMap(({ moves }) => moves);
  return all.filter(({ id }) => all.filter((move) => move.id === id).length === 1);
};
export type BudgetWorth = WorthBudget & WorthReport & { moves: WorthMove[] };
export interface AllWorthReport {
  budgets: BudgetWorth[];
  lookalikes: Lookalike[];
}

export function summarizeWorth(current: NetWorthBreakdown, snapshots: WorthSnapshot[]): WorthSummary {
  const baseline = findBaselineSnapshotNearDaysAgo(snapshots, 30);
  const before = Number(baseline?.net_worth);
  return {
    current,
    change30Days: baseline && {
      amount: round(current.netWorth - before),
      percent: computePercentChange(before, current.netWorth),
      baselineDate: baseline.snapshot_date,
      baselineNetWorth: before,
    },
    snapshotCount: snapshots.length,
  };
}
export const withoutDetails = ({ current, change30Days, snapshotCount }: WorthSummary): WorthSummary => ({ current, change30Days, snapshotCount });

/**
 * One history for several budgets, with every day any of them has. A budget without a snapshot that
 * day keeps its last one. Before its first, it adds nothing.
 */
export function combineHistory(histories: WorthSnapshot[][]): WorthSnapshot[] {
  const byDay = new Map<string, Map<number, WorthSnapshot>>();
  histories.forEach((history, budget) => history.forEach((saved) => {
    const day = byDay.get(saved.snapshot_date) ?? new Map<number, WorthSnapshot>();
    byDay.set(saved.snapshot_date, day.set(budget, saved));
  }));
  const latest = new Map<number, WorthSnapshot>();
  return [...byDay.keys()].sort().map((date) => {
    byDay.get(date)!.forEach((saved, budget) => latest.set(budget, saved));
    const sum = (field: Exclude<keyof WorthSnapshot, "snapshot_date">) => round([...latest.values()].reduce((total, saved) => total + Number(saved[field]), 0));
    return { snapshot_date: date, net_worth: sum("net_worth"), total_accounts: sum("total_accounts"), total_assets: sum("total_assets"), total_credit_cards: sum("total_credit_cards"), total_loans: sum("total_loans") };
  });
}

/** Several budgets as if they were one. Each record says which budget it's in. */
export function combineWorth(budgets: (Pick<WorthBudget, "id" | "name"> & WorthReport)[]): WorthReport {
  const sum = (field: keyof NetWorthBreakdown) => round(budgets.reduce((total, { current }) => total + current[field], 0));
  const current = { totalAccounts: sum("totalAccounts"), totalCreditCards: sum("totalCreditCards"), totalLoans: sum("totalLoans"), totalAssets: sum("totalAssets"), netWorth: sum("netWorth") };
  const snapshots = combineHistory(budgets.map((budget) => budget.snapshots));
  return {
    ...summarizeWorth(current, snapshots),
    items: budgets.flatMap(({ id, name, items }) => items.map((item) => ({ ...item, budget: { id, name } }))),
    snapshots,
  };
}

export type WorthRange = "1m" | "6m" | "1y" | "all";
export const worthGroups = [
  {
    key: "cash",
    label: "Cash accounts",
    field: "totalAccounts",
    snapshot: "total_accounts",
    debt: false,
    href: "/new/accounts",
  },
  {
    key: "assets",
    label: "Investments & assets",
    field: "totalAssets",
    snapshot: "total_assets",
    debt: false,
    href: "/new/investments",
  },
  {
    key: "cards",
    label: "Credit cards",
    field: "totalCreditCards",
    snapshot: "total_credit_cards",
    debt: true,
    href: "/new/accounts",
  },
  {
    key: "loans",
    label: "Loans",
    field: "totalLoans",
    snapshot: "total_loans",
    debt: true,
    href: "/new/loans",
  },
] as const;

/** Compare with a real recorded date; never invent a balance at a range boundary. */
export function worthPeriod(
  snapshots: WorthSnapshot[],
  current: NetWorthBreakdown,
  today: string,
  range: WorthRange,
) {
  const history = snapshots
    .filter((s) => s.snapshot_date <= today)
    .sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));
  const cutoff =
    range === "all"
      ? null
      : localDate(
          subMonths(
            new Date(`${today}T12:00:00`),
            range === "1m" ? 1 : range === "6m" ? 6 : 12,
          ),
        );
  const prior = history.filter((s) => s.snapshot_date < today);
  const baseline =
    (cutoff
      ? prior.filter((s) => s.snapshot_date <= cutoff).at(-1)
      : undefined) ??
    prior[0] ??
    null;
  const visible = baseline
    ? history.filter(
        (s) =>
          s.snapshot_date >= baseline.snapshot_date && s.snapshot_date < today,
      )
    : [];
  const points = [
    ...visible.map((s) => ({
      date: s.snapshot_date,
      value: Number(s.net_worth),
      current: false,
    })),
    { date: today, value: current.netWorth, current: true },
  ];
  const drivers = baseline
    ? worthGroups.map((g) => ({
        ...g,
        before: Number(baseline[g.snapshot]),
        after: current[g.field],
        impact: round(
          (current[g.field] - Number(baseline[g.snapshot])) * (g.debt ? -1 : 1),
        ),
      }))
    : [];
  return {
    baseline,
    points,
    drivers,
    change: baseline
      ? round(current.netWorth - Number(baseline.net_worth))
      : null,
  };
}
