import { describe, it, expect } from "vitest";
import {
  assetIncome,
  assetStanding,
  holdingDraft,
  startsLiquid,
  isPaidOff,
  loanFinishEffects,
  prepareHolding,
  loanReduction,
  paymentDay,
  yearAhead,
} from "../long-term-planning";
import { interfaceRoute } from "../new-look";
import type { IncomeStream, Loan, NonCashAsset } from "../types";
const loan = {
  id: 1,
  name: "Car",
  balance: 8000,
  starting_balance: 12000,
  minimum_payment: 325,
  interest_rate: 5.25,
  payment_due_date: 15,
  institution: "Lender",
  open_date: null,
  maturity_date: null,
  include_in_net_worth: true,
  linked_non_cash_asset_id: null,
} as Loan;
const asset = {
  id: 2,
  name: "Retirement",
  asset_type: "investment",
  current_value: 42000,
  estimated_return_percentage: 6.5,
  is_liquid: false,
  is_rmd_qualified: true,
  rentcast_enabled: false,
} as NonCashAsset;
describe("long-term account editing", () => {
  it("patches only changed details without replaying a balance or forecast settings", () => {
    expect(
      prepareHolding(
        "loans",
        { ...holdingDraft(loan), name: "Car loan" },
        loan,
      ),
    ).toEqual({ name: "Car loan" });
    expect(
      prepareHolding(
        "investments",
        { ...holdingDraft(asset), name: "IRA" },
        asset,
      ),
    ).toEqual({ name: "IRA" });
  });
  it("starts a new investment as money somebody could take out, and leaves saved ones alone", () => {
    expect(holdingDraft()).toMatchObject({ type: "investment", liquid: true });
    expect(holdingDraft(asset).liquid).toBe(false);
    expect([startsLiquid("cryptocurrency"), startsLiquid("real_estate"), startsLiquid("vehicle")]).toEqual([true, false, false]);
  });
  it("quick updates send exactly the balance field, including zero", () => {
    expect(
      prepareHolding(
        "loans",
        { ...holdingDraft(loan), amount: "0", name: "ignored" },
        loan,
        true,
      ),
    ).toEqual({ balance: 0 });
    expect(
      prepareHolding(
        "investments",
        { ...holdingDraft(asset), amount: "45000" },
        asset,
        true,
      ),
    ).toEqual({ current_value: 45000 });
  });
  it("does not mistake an empty optional value for zero", () => {
    expect(
      prepareHolding("loans", { ...holdingDraft(loan), rate: "" }, loan)
        .interest_rate,
    ).toBeNull();
    expect(
      prepareHolding("loans", { ...holdingDraft(loan), rate: "0" }, loan)
        .interest_rate,
    ).toBe(0);
  });
  it.each(["", "NaN", "1e6", "1.001", "-100", "Infinity"])(
    "rejects invalid recorded amounts %s",
    (amount) => {
      expect(() =>
        prepareHolding("loans", { ...holdingDraft(loan), amount }, loan),
      ).toThrow();
      expect(() =>
        prepareHolding(
          "investments",
          { ...holdingDraft(asset), amount },
          asset,
        ),
      ).toThrow();
    },
  );
  it("validates dates, payment days, rates and asset links", () => {
    for (const changes of [
      { opened: "2026-02-30" },
      { due: "32" },
      { due: "1.5" },
      { rate: "101" },
      { linkedAsset: "0" },
      { linkedAsset: "1x" },
    ])
      expect(() =>
        prepareHolding("loans", { ...holdingDraft(loan), ...changes }, loan),
      ).toThrow();
  });
  it("preserves automatic property valuation configuration during ordinary edits", () => {
    const property = {
      ...asset,
      asset_type: "real_estate" as const,
      rentcast_enabled: true,
    };
    expect(
      prepareHolding(
        "investments",
        { ...holdingDraft(property), name: "Our home" },
        property,
      ),
    ).toEqual({ name: "Our home" });
    expect(() =>
      prepareHolding(
        "investments",
        { ...holdingDraft(property), type: "vehicle" },
        property,
      ),
    ).toThrow("automatic property valuations");
  });
  it("keeps original debt separate from total payments and accepts debt above the starting amount", () => {
    expect(loanReduction(loan)).toMatchObject({
      start: 12000,
      reduction: 4000,
    });
    expect(loanReduction({ ...loan, balance: 13000 })?.reduction).toBe(-1000);
    expect(loanReduction({ ...loan, starting_balance: 0 })).toBeNull();
    expect(loanReduction({ ...loan, starting_balance: null })).toBeNull();
  });
  it("describes saved due days without claiming a payment status", () => {
    expect(paymentDay(11)).toBe("11th of each month");
    expect(paymentDay(22)).toBe("22nd of each month");
    expect(paymentDay(null)).toBe("No due day saved");
  });
  it("switches interfaces at the matching detail page", () => {
    expect(interfaceRoute("/loans/12", "new")).toBe("/new/loans/12");
    expect(interfaceRoute("/new/loans/12", "classic")).toBe("/loans/12");
    expect(interfaceRoute("/non-cash-assets/9", "new")).toBe(
      "/new/investments/9",
    );
    expect(interfaceRoute("/new/investments/9", "classic")).toBe(
      "/non-cash-assets/9",
    );
  });
});

const van = {
  ...asset,
  id: 3,
  name: "Van",
  asset_type: "vehicle",
  current_value: 21500,
  estimated_return_percentage: -12,
  vin: null,
} as NonCashAsset;
const owing = (id: number, balance: number, more: Partial<Loan> = {}) =>
  ({ ...loan, id, balance, linked_non_cash_asset_id: 3, ...more }) as Loan;
describe("vehicle VINs", () => {
  const edit = (draft: object, original: NonCashAsset = van) =>
    prepareHolding(
      "investments",
      { ...holdingDraft(original), ...draft },
      original,
    );
  it("saves a cleaned-up VIN for a vehicle only", () => {
    expect(edit({ vin: "5yjsa1e27 hf000337" })).toEqual({
      vin: "5YJSA1E27HF000337",
    });
    expect(edit({ vin: "5YJSA1E27HF000337" }, asset)).toEqual({});
    expect(
      prepareHolding("investments", {
        ...holdingDraft(),
        name: "Van",
        amount: "100",
        type: "vehicle",
        vin: "5YJSA1E27HF000337",
      }),
    ).toMatchObject({ asset_type: "vehicle", vin: "5YJSA1E27HF000337" });
  });
  it("stops a wrong VIN but never blocks other edits over one saved long ago", () => {
    expect(() => edit({ vin: "5YJSA1E27HF000" })).toThrow("some are missing");
    const old = { ...van, vin: "ASK THE DEALER" } as NonCashAsset;
    expect(edit({ name: "Work van" }, old)).toEqual({ name: "Work van" });
  });
  it("clears the VIN when it is emptied or the asset stops being a vehicle", () => {
    const saved = { ...van, vin: "5YJSA1E27HF000337" } as NonCashAsset;
    expect(edit({ vin: "" }, saved)).toEqual({ vin: null });
    expect(edit({ type: "other" }, saved)).toEqual({
      asset_type: "other",
      vin: null,
    });
  });
});
describe("what a loan and its asset mean to each other", () => {
  it("shows value, debt and the share that is yours, including when more is owed", () => {
    expect(assetStanding(van, [owing(1, 10750), loan])).toMatchObject({
      owed: 10750,
      equity: 10750,
      share: 50,
    });
    expect(assetStanding(van, [owing(1, 23000)])).toMatchObject({
      equity: -1500,
      share: 0,
    });
    expect(assetStanding({ ...van, current_value: 0 }, []).share).toBe(0);
  });
  it("previews finishing a loan against net worth and every loan on the asset", () => {
    const loans = [owing(1, 9000.1), owing(2, 1000.2)];
    expect(loanFinishEffects(loans[0], van, loans)).toEqual({
      netWorth: 9000.1,
      asset: {
        name: "Van",
        equityBefore: 11499.7,
        equityAfter: 20499.8,
        stillOwed: 1000.2,
      },
    });
    expect(
      loanFinishEffects(
        owing(1, 9000, { include_in_net_worth: false }),
        undefined,
        loans,
      ),
    ).toEqual({ netWorth: 0, asset: null });
  });
  it("calls a loan paid off only at zero", () => {
    expect(isPaidOff(owing(1, 0))).toBe(true);
    expect(isPaidOff(owing(1, 0.01))).toBe(false);
  });
  it("turns the assumed yearly change into a value a year from now", () => {
    expect(yearAhead(van)).toEqual({ rate: -12, label: "−12%", value: 18920 });
    expect(yearAhead(asset)).toEqual({ rate: 6.5, label: "+6.5%", value: 44730 });
  });
  it("adds up only the income linked to the asset", () => {
    const stream = (id: number, annual: number, linked: number | null) =>
      ({ id, annual_income: annual, linked_non_cash_asset_id: linked }) as IncomeStream;
    const result = assetIncome(asset, [
      stream(1, 1200, 2),
      stream(2, 900, 2),
      stream(3, 80000, null),
    ]);
    expect(result.streams.map((s) => s.id)).toEqual([1, 2]);
    expect(result.yearly).toBe(2100);
    expect(result.percentOfValue).toBeCloseTo(5);
  });
});
