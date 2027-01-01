import { describe, expect, it } from "vitest";
import {
  incomeMultiplier,
  incomeSourceIssue,
  incomeSummary,
  validateIncomeSource,
} from "../income-planning";
import { calculateStreamMonthlyNet } from "../income-calculations";
import { interfaceRoute } from "../new-look";
import type { IncomeStream, PayFrequency } from "../types";

const source = (overrides: Partial<IncomeStream> = {}): IncomeStream => ({
  id: 1,
  account_id: 1,
  name: "Main job",
  annual_income: 78000,
  tax_rate: 0.2,
  pay_frequency: "bi-weekly",
  include_extra_paychecks: true,
  pre_tax_deduction_items: [],
  include_in_budget: true,
  sort_order: 0,
  created_at: "",
  updated_at: "",
  ...overrides,
});

describe("income planning entry", () => {
  it.each<[PayFrequency, number]>([
    ["weekly", 52],
    ["bi-weekly", 26],
    ["semi-monthly", 24],
    ["monthly", 12],
    ["quarterly", 4],
    ["annually", 1],
  ])("annualizes paycheck entry for %s", (schedule, count) => {
    expect(3000 * incomeMultiplier("paycheck", schedule)).toBe(3000 * count);
    expect(incomeMultiplier("month", schedule)).toBe(12);
    expect(incomeMultiplier("year", schedule)).toBe(1);
  });
  it("uses the existing monthly calculation and excludes sources kept outside the plan", () => {
    const job = source({
      pre_tax_deduction_items: [
        { id: "retirement", name: "Retirement", type: "percentage", value: 10 },
        { id: "health", name: "Health", type: "fixed", value: 100 },
      ],
    });
    const summary = incomeSummary([
      job,
      source({ id: 2, include_in_budget: false, annual_income: 120000 }),
    ]);
    expect(summary.gross).toBe(6500);
    expect(summary.deductions).toBeCloseTo(650 + 2600 / 12);
    expect(summary.net).toBe(calculateStreamMonthlyNet(job));
    expect(summary.gross - summary.deductions - summary.taxes).toBeCloseTo(
      summary.net,
    );
  });
  it("preserves the existing two-paycheck planning calculation", () => {
    const job = source({ include_extra_paychecks: false });
    expect(incomeSummary([job])).toEqual({
      gross: 6000,
      net: 4700,
      deductions: 0,
      taxes: 1300,
    });
  });
  it("has a zero estimate when all sources are excluded", () => {
    expect(incomeSummary([source({ include_in_budget: false })])).toEqual({
      gross: 0,
      net: 0,
      deductions: 0,
      taxes: 0,
    });
  });
  it("validates names, amounts, rates and deductions without silently coercing bad input to zero", () => {
    expect(validateIncomeSource(source())).toBeNull();
    for (const changes of [
      { name: " " },
      { annual_income: NaN },
      { annual_income: -1 },
      { annual_income: Infinity },
      { tax_rate: NaN },
      { tax_rate: 1.01 },
      { tax_rate: -0.01 },
    ]) {
      expect(validateIncomeSource(source(changes))).not.toBeNull();
    }
    for (const deduction of [
      { name: "", type: "fixed" as const, value: 10 },
      { name: "Health", type: "fixed" as const, value: NaN },
      { name: "Retirement", type: "percentage" as const, value: 101 },
      { name: "Health", type: "fixed" as const, value: 3001 },
    ]) {
      expect(
        validateIncomeSource(
          source({ pre_tax_deduction_items: [{ id: "test", ...deduction }] }),
        ),
      ).not.toBeNull();
    }
    expect(
      validateIncomeSource(
        source({
          pre_tax_deduction_items: [
            { id: "a", name: "A", type: "percentage", value: 60 },
            { id: "b", name: "B", type: "percentage", value: 50 },
          ],
        }),
      ),
    ).not.toBeNull();
    expect(
      validateIncomeSource(source({ annual_income: 0, tax_rate: 0 })),
    ).toBeNull();
  });
  it.each<[string, Partial<IncomeStream>, string]>([
    ["name", { name: " " }, "Give this income source a name."],
    ["amount", { annual_income: NaN }, "Enter a valid nonnegative pay amount."],
    [
      "tax",
      { tax_rate: -1 },
      "Enter an estimated tax rate between 0% and 100%.",
    ],
    ["frequency", { pay_frequency: undefined }, "Choose a pay schedule."],
  ])(
    "identifies the %s field and preserves the validation message",
    (field, changes, message) => {
      const job = source(changes);
      expect(incomeSourceIssue(job)).toEqual({ field, message });
      expect(validateIncomeSource(job)).toBe(message);
    },
  );
  it("points to the first invalid deduction in a long list, then checks the total", () => {
    const items = Array.from({ length: 15 }, (_, i) => ({
      id: String(i),
      name: `Deduction ${i + 1}`,
      type: "fixed" as const,
      value: 200,
    }));
    const job = source({ pre_tax_deduction_items: items });
    items[13].name = "";
    items[14].value = -1;
    expect(incomeSourceIssue(job)).toEqual({
      field: "deduction-13-name",
      message: "Give each deduction a name.",
    });
    items[13].name = "Health";
    expect(incomeSourceIssue(job)).toEqual({
      field: "deduction-14-value",
      message:
        "Enter valid nonnegative deductions; percentages cannot exceed 100%.",
    });
    items[14].value = 201;
    expect(incomeSourceIssue(job)).toEqual({
      field: "deductions",
      message: "Pre-tax deductions cannot exceed gross pay per paycheck.",
    });
    items[14].value = 200;
    expect(incomeSourceIssue(job)).toBeNull();
    expect(validateIncomeSource(job)).toBeNull();
  });
  it("switches between the matching income pages", () => {
    expect(interfaceRoute("/income", "new")).toBe("/new/income");
    expect(interfaceRoute("/new/income", "classic")).toBe("/income");
  });
});
