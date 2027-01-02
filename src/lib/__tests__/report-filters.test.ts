import { describe, expect, it } from "vitest";
import { monthlySpending } from "../../components/reports/trends/monthly";
import { merchantReportTransactionIds, merchantsForCategory } from "../report-filters";

describe("merchant report system-category filter", () => {
  const categories = [{ id: 1, is_system: false }, { id: 2, is_system: true }];
  const transactions = [
    { id: 10, splits: [{ id: 1, transaction_id: 10, category_id: 1, amount: 25 }] },
    { id: 11, splits: [{ id: 2, transaction_id: 11, category_id: 2, amount: 1000 }] },
    { id: 12, splits: [{ id: 3, transaction_id: 12, category_id: 1, amount: 25 }, { id: 4, transaction_id: 12, category_id: 2, amount: 975 }] },
    { id: 13, splits: [] },
  ].map(t => ({ ...t, splits: t.splits.map(s => ({ ...s, created_at: "", category_name: "Test category" })) }));
  it("excludes system and mixed-system transactions before grouped totals are requested", () => {
    expect(merchantReportTransactionIds(transactions, categories, false)).toEqual([10, 13]);
  });
  it("includes all selected transactions when system categories are requested", () => {
    expect(merchantReportTransactionIds(transactions, categories, true)).toEqual([10, 11, 12, 13]);
  });
  it("matches a group once, even if several patterns match the selected category", () => {
    const groups = [{ patterns: ["Shop 10", "Shop 12"] }, { patterns: ["Shop 11"] }];
    const rows = transactions.map((t) => ({ ...t, description: "Shop " + t.id }));
    expect(merchantsForCategory(groups, rows, 1)).toEqual([groups[0]]);
    expect(merchantsForCategory(groups, rows, 2)).toEqual(groups);
    expect(merchantsForCategory(groups, rows, 4)).toEqual([]);
    expect(merchantsForCategory(groups, rows, null)).toEqual(groups);
  });

  it("shares net monthly spending across charts without counting transfer or buffer amounts", () => {
    const rows = transactions.map((t) => ({ ...t, date: "2027-01-02", transaction_type: "expense" as const }));
    const refund = { ...rows[0], date: "2026-12-29", transaction_type: "income" as const };
    const unknown = { ...rows[0], splits: [{ ...rows[0].splits[0], category_id: 77 }] };
    const buffer = { ...rows[0], splits: [{ ...rows[0].splits[0], category_id: 3 }] };
    const months = monthlySpending([...rows, refund, unknown, buffer], [...categories, { id: 3, is_system: false, is_buffer: true }]);
    expect(months).toEqual([
      { month: "Dec 2026", monthKey: "2026-12", total: -25, totalTransactions: 1, categorizedTransactions: 1, uncategorizedTransactions: 0, systemTransactions: 0 },
      { month: "Jan 2027", monthKey: "2027-01", total: 50, totalTransactions: 3, categorizedTransactions: 2, uncategorizedTransactions: 1, systemTransactions: 3 },
    ]);
    expect(monthlySpending([], categories)).toEqual([]);
  });
});
