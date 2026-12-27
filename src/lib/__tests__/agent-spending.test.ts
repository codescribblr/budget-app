import { describe, expect, it } from "vitest";
import type { ReportCategory } from "../budget-review";
import type { BudgetReviewRow } from "../budget-review-data";
import {
  findByName,
  monthsIn,
  NO_ENVELOPE,
  searchTransactions,
  summarizeSpending,
  type MoneySource,
} from "../agents/spending";

const categories: ReportCategory[] = [
  { id: 1, name: "Groceries", monthly_amount: 600, current_balance: 200 },
  { id: 2, name: "Dining out", monthly_amount: 200, current_balance: -10 },
  { id: 3, name: "Transfer", monthly_amount: 0, current_balance: 0, is_system: true },
];
const checking: MoneySource = { id: 7, name: "Checking", kind: "account" };
const visa: MoneySource = { id: 7, name: "Visa", kind: "credit card" };
const sources = [checking, visa];

const row = (
  id: number,
  date: string,
  amount: number,
  splits: [number, number][],
  extra: Partial<BudgetReviewRow> = {},
) =>
  ({
    id,
    date,
    total_amount: amount,
    transaction_type: "expense",
    description: `ROW ${id}`,
    merchant_name: `Shop ${id}`,
    account_id: 7,
    credit_card_id: null,
    splits: splits.map(([category_id, part]) => ({ category_id, amount: part })),
    ...extra,
  }) as BudgetReviewRow;

const rows = [
  row(1, "2026-12-02", 100, [[1, 70], [2, 30]], { merchant_name: "Target" }),
  row(2, "2026-12-03", 20.35, [[1, 20.35]], { transaction_type: "income", merchant_name: "Whole Foods" }),
  row(3, "2026-12-04", 500, [[3, 500]]),
  row(4, "2026-12-05", 9.99, []),
  row(5, "2026-12-06", 40.1, [[1, 40.1]], { account_id: null, credit_card_id: 7, merchant_name: "Whole Foods" }),
  row(6, "2026-11-04", 60, [[1, 60]]),
];
const period = { start: "2026-12-01", end: "2026-12-31" };
const spending = (options: object = {}) =>
  summarizeSpending(rows, categories, sources, { period, groupBy: "envelope", limit: 50, ...options });

describe("agent spending totals", () => {
  it("keeps refunds apart, counts unassigned money and lists transfers on their own", () => {
    const result = spending();
    expect(result.totals).toEqual({
      spent: 150.09,
      money_in: 20.35,
      net_spent: 129.74,
      transactions: 4,
      without_an_envelope: 9.99,
    });
    expect(result.not_counted_in_totals).toEqual([{ envelope: "Transfer", spent: 500, money_in: 0 }]);
  });

  it("counts only an envelope's own part of a split purchase", () => {
    expect(spending({ envelope: categories[1] }).totals.spent).toBe(30);
    const found = searchTransactions(rows, categories, sources, {
      envelope: categories[1], sort: "newest", limit: 50, offset: 0,
    });
    expect(found.totals_for_all_matches.spent).toBe(30);
    expect(found.transactions[0].amount).toBe(100);
  });

  it("does not confuse a bank account and a card that share an id", () => {
    expect(spending({ source: visa }).totals.spent).toBe(40.1);
    expect(spending({ groupBy: "account" }).groups).toEqual([
      expect.objectContaining({ account: "Checking", spent: 109.99 }),
      expect.objectContaining({ account: "Visa", spent: 40.1 }),
    ]);
  });

  it("groups by month without counting days outside the dates asked for", () => {
    const result = spending({ groupBy: "month", period: { start: "2026-11-05", end: "2026-12-03" } });
    expect(result.groups).toEqual([
      expect.objectContaining({ month: "2026-11", spent: 0 }),
      expect.objectContaining({ month: "2026-12", spent: 100 }),
    ]);
  });

  it("says when some groups were left out", () => {
    expect(spending({ limit: 1 })).toMatchObject({ groups: [{ envelope: "Groceries" }], groups_not_shown: 2 });
  });
});

describe("agent transaction search", () => {
  it("totals every match, not only the page it lists", () => {
    const result = searchTransactions(rows, categories, sources, { sort: "largest", limit: 2, offset: 0 });
    expect(result.transactions.map((item) => item.id)).toEqual([3, 1]);
    expect(result).toMatchObject({ matches: 6, next_offset: 2, totals_for_all_matches: { spent: 710.09, money_in: 20.35 } });
  });

  it("finds transactions with no envelope", () => {
    const result = searchTransactions(rows, categories, sources, {
      envelope: NO_ENVELOPE, sort: "newest", limit: 50, offset: 0,
    });
    expect(result.transactions.map((item) => item.id)).toEqual([4]);
  });
});

describe("agent lookups", () => {
  it("matches a name loosely, and lists the choices when it can't tell", () => {
    expect(findByName(categories, "groc", "envelope").id).toBe(1);
    expect(() => findByName(categories, "r", "envelope")).toThrow("More than one envelope matches");
    expect(() => findByName(categories, "Rent", "envelope")).toThrow("Choose one of: Groceries, Dining out, Transfer");
    expect(() => findByName(categories, " ", "envelope")).toThrow("Choose one of");
  });

  it("lists months across a new year and refuses a range that is too long", () => {
    expect(monthsIn("2026-11-20", "2027-01-02")).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(() => monthsIn("2000-01-01", "2026-01-01")).toThrow("60 months");
  });
});
