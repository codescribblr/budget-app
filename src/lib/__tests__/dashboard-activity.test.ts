import { describe, expect, it } from "vitest";
import {
  summarizeDashboardActivity,
  envelopesNeedingAttention,
  type ActivityTransaction,
} from "../dashboard-activity";
import type { Category } from "../types";

function expense(
  date: string,
  category_id = 1,
  amount = 42,
): ActivityTransaction {
  return {
    date,
    transaction_type: "expense",
    description: "Gas",
    total_amount: amount,
    account_id: null,
    credit_card_id: null,
    splits: [{ category_id, amount, categories: null }],
  };
}
function envelope(
  id: number,
  current_balance: number,
  extra: Partial<Category> = {},
): Category {
  return {
    id,
    current_balance,
    name: String(id),
    monthly_amount: 100,
    sort_order: 0,
    is_system: false,
    created_at: "",
    updated_at: "",
    ...extra,
  };
}
const summarize = (rows: ActivityTransaction[]) =>
  summarizeDashboardActivity(rows, "2026-12-05");

describe("dashboard envelope attention", () => {
  const history = ["09", "10", "11"].flatMap((month) => [
    ...["02", "15", "26"].map((day) => expense(`2026-${month}-${day}`)),
    expense(`2026-${month}-01`, 2, 500),
    expense(`2026-${month}-01`, 3, 45),
    expense(`2026-${month}-03`, 3, 45),
  ]);
  it("shows gas with a purchase still to come and skips paid charity and infrequent bills", () => {
    const rows = [
      ...history,
      expense("2026-12-01"),
      expense("2026-12-03"),
      expense("2026-12-01", 2, 500),
      expense("2026-12-01", 3, 45),
      expense("2026-12-03", 3, 45),
    ];
    const categories = [
      envelope(1, 20),
      envelope(2, 0),
      envelope(3, 20),
      envelope(4, -3),
    ];
    const result = summarize(rows);
    expect(result.expectedSpending[1]).toEqual({
      purchasesLeft: 1,
      amount: 42,
    });
    expect(
      envelopesNeedingAttention(categories, result).map((c) => c.id),
    ).toEqual([4, 1]);
    expect(
      envelopesNeedingAttention(
        categories,
        summarize([...rows, expense("2026-12-04")]),
      ).map((c) => c.id),
    ).toEqual([4]);
    expect(
      envelopesNeedingAttention([envelope(1, 42), envelope(1, 0)], result),
    ).toEqual([]);
  });
  it("shows every negative ordinary envelope even without spending history", () => {
    const negatives = Array.from({ length: 10 }, (_, i) => envelope(i, -1 - i));
    const categories = [
      ...negatives,
      envelope(11, 20),
      envelope(12, -20, { is_archived: true }),
      envelope(13, -50, { is_buffer: true }),
      envelope(14, -20, { is_system: true }),
    ];
    expect(envelopesNeedingAttention(categories, null)).toEqual(
      negatives.reverse(),
    );
    expect(envelopesNeedingAttention([envelope(1, 20)], summarize([]))).toEqual(
      [],
    );
  });
  it("counts repeat splits once and ignores a single unusually busy month", () => {
    const split = expense("2026-12-01");
    split.splits.push({ ...split.splits[0] });
    expect(
      summarize([...history, split]).expectedSpending[1].purchasesLeft,
    ).toBe(2);
    const seasonal = history.filter(
      (row) =>
        row.splits[0].category_id !== 1 || row.date.startsWith("2026-11"),
    );
    expect(summarize(seasonal).expectedSpending[1]).toBeUndefined();
  });
});

describe("expected spending and the time left in the month", () => {
  // Five $34 purchases a month, with the history ending November 24.
  const history = ["09", "10", "11"].flatMap((month) =>
    ["02", "08", "13", "19", "24"].map((day) =>
      expense(`2026-${month}-${day}`, 1, 34),
    ),
  );
  const activityOn = (today: string, ...extra: ActivityTransaction[]) =>
    summarizeDashboardActivity([...history, ...extra], today);
  const expectedOn = (today: string, ...extra: ActivityTransaction[]) =>
    activityOn(today, ...extra).expectedSpending[1];
  const shownOn = (today: string, balance: number) =>
    envelopesNeedingAttention([envelope(1, balance)], activityOn(today)).length;

  it("limits the forecast to the days left when nothing is recorded near month end", () => {
    expect(expectedOn("2026-12-25")).toEqual({ purchasesLeft: 1, amount: 34 });
    expect(shownOn("2026-12-25", 33)).toBe(1);
    // Enough for the one purchase still likely, though not for a whole month of them.
    expect(shownOn("2026-12-25", 34)).toBe(0);
    expect(expectedOn("2026-12-31")).toBeUndefined();
    expect(shownOn("2026-12-31", 1)).toBe(0);
    expect(shownOn("2026-12-31", -1)).toBe(1);
  });
  it("still expects a whole month when nothing is recorded yet on the 1st", () => {
    expect(expectedOn("2026-12-01")).toEqual({ purchasesLeft: 5, amount: 170 });
    expect(shownOn("2026-12-01", 169)).toBe(1);
    expect(shownOn("2026-12-01", 170)).toBe(0);
  });
  it("subtracts recorded purchases without a time limit while records are up to date", () => {
    const recorded = [
      expense("2026-12-04", 1, 34),
      expense("2026-12-14", 1, 34),
    ];
    expect(expectedOn("2026-12-15", ...recorded)).toEqual({
      purchasesLeft: 3,
      amount: 102,
    });
    // A purchase from any envelope shows the budget's records are current.
    expect(expectedOn("2026-12-25", expense("2026-12-24", 2))).toEqual({
      purchasesLeft: 5,
      amount: 170,
    });
  });
  it("limits the forecast once this month's purchases stop more than a week before today", () => {
    const recorded = expense("2026-12-16", 1, 34);
    expect(expectedOn("2026-12-23", recorded).purchasesLeft).toBe(4);
    expect(expectedOn("2026-12-24", recorded).purchasesLeft).toBe(1);
  });
  it("never expects more than the usual count leaves after the purchases already recorded", () => {
    const recorded = ["01", "02", "03", "04"].map((day) =>
      expense(`2026-12-${day}`, 1, 34),
    );
    expect(expectedOn("2026-12-12", ...recorded).purchasesLeft).toBe(1);
  });
  it("does not treat a deposit as proof that purchases are up to date", () => {
    const deposit = {
      ...expense("2026-12-24"),
      transaction_type: "income",
    };
    expect(expectedOn("2026-12-25", deposit).purchasesLeft).toBe(1);
  });
});

describe("dashboard paycheck activity", () => {
  const deposit = {
    ...expense("2026-11-29"),
    description: "Employer payroll",
    transaction_type: "income",
  };
  it("accepts the oldest day in the seven-day window and returns the latest qualifying deposit", () => {
    expect(summarize([deposit]).paycheckDate).toBe("2026-11-29");
    expect(
      summarize([{ ...deposit, date: "2026-12-05" }, deposit]).paycheckDate,
    ).toBe("2026-12-05");
  });
  it("recognizes a paycheck category even if the memo only identifies the employer by name", () => {
    expect(
      summarize([
        {
          ...deposit,
          description: "Acme Inc.",
          splits: [
            { category_id: 6, amount: 500, categories: { name: "Paychecks" } },
          ],
        },
      ]).paycheckDate,
    ).toBe(deposit.date);
  });
  it.each([
    { date: "2026-11-28" },
    { date: "2026-12-06" },
    { total_amount: 0 },
    { credit_card_id: 2 },
    { transaction_type: "expense" },
    { description: "ACH deposit" },
    { description: "IRS refund direct deposit" },
    { description: "Payroll reversal" },
    { description: "Transfer from payroll account" },
  ])("ignores ineligible activity %j", (override) => {
    expect(summarize([{ ...deposit, ...override }]).paycheckDate).toBeNull();
  });
});

it("counts individual transactions across 90 calendar days for each bank account and card", () => {
  const bank = { ...expense("2026-09-07"), account_id: 1 };
  bank.splits.push(bank.splits[0]);
  const card = { ...bank, account_id: null, credit_card_id: 1 };
  const rows = [
    bank,
    card,
    { ...card, date: "2026-12-05", transaction_type: "income" },
    { ...bank, date: "2026-09-06" },
    { ...card, date: "2026-12-06" },
    expense("2026-11-11"),
  ];
  expect(summarize(rows).accountCounts).toEqual({
    "account-1": 1,
    "card-1": 2,
  });
});
