import { describe, expect, it } from "vitest";
import { combineHistory, combineWorth, summarizeWorth, worthItems, worthPeriod, type WorthSnapshot } from "../net-worth-report";
import { computeNetWorthBreakdown } from "../net-worth";
import { isPairKey, lookalikes, pairKey, sameName, type KnownRecord } from "../same-account";
import { thatCount } from "../what-counts";
import { addUpBudgets, type ForecastBudget } from "../forecast-budgets";
import type { Account, CreditCard, IncomeStream, Loan, NonCashAsset } from "../types";

const on = (snapshot_date: string, cash: number, assets = 0, cards = 0, loans = 0): WorthSnapshot =>
  ({ snapshot_date, total_accounts: cash, total_assets: assets, total_credit_cards: cards, total_loans: loans, net_worth: Math.round((cash + assets - cards - loans) * 100) / 100 });
const budget = (id: number, name: string, [cash, assets, card, loan]: number[], snapshots: WorthSnapshot[]) => {
  const held = [
    [{ id: 1, name: "Everyday", balance: cash, include_in_totals: true }, { id: 2, name: "Left out", balance: 999, include_in_totals: false }] as Account[],
    [{ id: 1, name: "Card", current_balance: card }] as CreditCard[],
    [{ id: 1, name: "Loan", balance: loan, include_in_net_worth: true }] as Loan[],
    [{ id: 1, name: "House", current_value: assets }] as NonCashAsset[],
  ] as const;
  const breakdown = computeNetWorthBreakdown([...held[0]], [...held[1]], [...held[2]], [...held[3]]);
  return { id, name, ...summarizeWorth(breakdown, snapshots), items: worthItems([...held[0]], [...held[1]], [...held[2]], [...held[3]]), snapshots };
};

describe("net worth across budgets", () => {
  const home = budget(1, "Personal", [4000, 300000, 1500, 0], [on("2026-01-01", 100.1), on("2026-01-02", 200), on("2026-01-04", 300)]);
  const rentals = budget(2, "Rentals", [9000, 250000, 0, 180000], [on("2026-01-02", 0.2, 50, 0, 80), on("2026-01-03", 10)]);

  it("adds up every part, to the cent", () => {
    expect(combineWorth([home, rentals]).current).toEqual({ totalAccounts: 13000, totalAssets: 550000, totalCreditCards: 1500, totalLoans: 180000, netWorth: 381500 });
  });

  it("equals the sum of the budgets on every day of the history", () => {
    // Made-up histories with gaps, credits and different starts.
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const cents = () => Math.round((random() - 0.3) * 1e7) / 100;
    const days = Array.from({ length: 400 }, (_, n) => new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10));
    const histories = [0, 60, 200].map((start) => days.slice(start).filter(() => random() > 0.25).map((day) => on(day, cents(), cents(), cents(), cents())));
    const combined = combineHistory(histories);
    expect(combined.map((day) => day.snapshot_date)).toEqual([...new Set(histories.flat().map((day) => day.snapshot_date))].sort());
    for (const day of combined) {
      const known = histories.map((history) => history.filter((saved) => saved.snapshot_date <= day.snapshot_date).at(-1));
      for (const field of ["net_worth", "total_accounts", "total_assets", "total_credit_cards", "total_loans"] as const)
        expect(day[field]).toBeCloseTo(known.reduce((sum, saved) => sum + (saved?.[field] ?? 0), 0), 5);
    }
  });

  it("keeps the last value on a day without one, and adds nothing before a budget's first", () => {
    expect(combineHistory([home.snapshots, rentals.snapshots]).map(({ snapshot_date, net_worth }) => [snapshot_date, net_worth])).toEqual([["2026-01-01", 100.1], ["2026-01-02", 170.2], ["2026-01-03", 210], ["2026-01-04", 310]]);
    expect(combineHistory([])).toEqual([]);
  });

  it("says which budget each record is in, and gives one budget alone the same numbers as its own report", () => {
    expect(combineWorth([home, rentals]).items.filter(({ group }) => group === "cash").map(({ name, budget }) => `${name} in ${budget?.name}`)).toEqual(["Everyday in Personal", "Left out in Personal", "Everyday in Rentals", "Left out in Rentals"]);
    const alone = combineWorth([home]);
    expect([alone.current, alone.snapshots]).toEqual([home.current, home.snapshots]);
    expect(worthPeriod(alone.snapshots, alone.current, "2026-01-05", "all")).toEqual(worthPeriod(home.snapshots, home.current, "2026-01-05", "all"));
  });

  it("counts the only budget there is, whatever was chosen", () => {
    const [off, both] = [{ netWorth: false, retirement: true }, { netWorth: true, retirement: false }];
    expect(thatCount([off], "netWorth")).toEqual([off]);
    expect(thatCount([off, both], "netWorth")).toEqual([both]);
    expect(thatCount([off, both], "retirement")).toEqual([off]);
  });
});

describe("the same account in two budgets", () => {
  const record = (id: number, budgetId: number, name: string, bank?: [string, string], kind: KnownRecord["kind"] = "cash"): KnownRecord =>
    ({ kind, id, name, budget: { id: budgetId, name: `Budget ${budgetId}` }, ...(bank && { bank: { id: bank[0], digits: bank[1] } }) });
  const pairs = (records: KnownRecord[], different: string[] = []) => lookalikes(records, different).map(({ key }) => key);

  it.each([
    ["the same bank and last digits, under other names", record(1, 1, "Rent money", ["bank", "1234"]), record(2, 2, "Checking", ["bank", "1234"]), true],
    ["the same bank and name with other digits", record(1, 1, "Oak Street", ["bank", "1234"]), record(2, 2, "Oak Street", ["bank", "9999"]), false],
    ["the same digits at another bank", record(1, 1, "Oak Street", ["bank", "1234"]), record(2, 2, "Oak Street", ["other", "1234"]), false],
    ["the same name, one typed in by hand", record(1, 1, "Oak Street  checking", ["bank", "1234"]), record(2, 2, "OAK street: Checking"), true],
    ["a name lots of accounts have", record(1, 1, "Main checking"), record(2, 2, "Main Checking"), false],
    ["two in one budget", record(1, 1, "Oak Street"), record(2, 1, "Oak Street"), false],
    ["a loan and the house it's for", record(1, 1, "12 Oak Street", undefined, "loans"), record(2, 2, "12 Oak Street", undefined, "assets"), false],
  ])("%s", (_, first, second, same) => {
    expect(pairs([first, second]).length).toBe(same ? 1 : 0);
  });

  it("stays quiet about a pair someone said is different, in either order", () => {
    const [a, b] = [record(30, 1, "Oak Street"), record(4, 2, "Oak Street")];
    expect(pairKey(a, b)).toBe("cash:4|cash:30");
    expect(pairs([a, b], [pairKey(b, a)])).toEqual([]);
  });

  it("only takes keys it could have made", () => {
    expect(["cash:4|cash:30", "loans:1|loans:2"].every(isPairKey)).toBe(true);
    expect([null, "", "cash:4|loans:30", "cash:0|cash:1", "cash:4|cash:30 ", "cash:4|cash:30|cash:5"].some(isPairKey)).toBe(false);
  });

  it("reads names the way people do", () => {
    expect(sameName("Café Fund", "cafe fund")).toBe(true);
    expect(sameName("", "")).toBe(false);
  });
});

describe("the retirement forecast across budgets", () => {
  const stream = (annual_income: number, more: Partial<IncomeStream> = {}) => ({ annual_income, tax_rate: 0, pay_frequency: "monthly", include_extra_paychecks: false, pre_tax_deduction_items: [], include_in_budget: true, linked_non_cash_asset_id: null, ...more }) as unknown as IncomeStream;
  const part = (more: Partial<ForecastBudget>): ForecastBudget => ({ id: 1, name: "One", accounts: [], assets: [], loans: [], creditCards: [], categories: [], incomeStreams: [], settings: {}, ...more });

  it("adds up envelopes, income and records", () => {
    const total = addUpBudgets([
      part({ incomeStreams: [stream(120000), stream(5000, { include_in_budget: false })], categories: [{ monthly_amount: 4000, is_system: false, is_buffer: false }, { monthly_amount: 900, is_system: false, is_buffer: true }], creditCards: [{ id: 1, current_balance: -50 }, { id: 2, current_balance: 70 }] as CreditCard[] }),
      part({ id: 2, incomeStreams: [stream(24000)], categories: [{ monthly_amount: 500, is_system: false, is_buffer: false }, { monthly_amount: 1, is_system: true, is_buffer: false }], accounts: [{ id: 9 }] as Account[] }),
    ]);
    expect([total.annualIncome, total.monthlyNetIncome, total.monthlyBudget]).toEqual([144000, 12000, 4500]);
    expect([total.accounts.length, total.incomeStreams.length]).toEqual([1, 3]);
    expect(total.creditCards.map((card) => card.current_balance)).toEqual([0, 70]);
  });

  it("keeps the income of a budget that only has older settings", () => {
    const older = part({ settings: { annual_income: "60000", tax_rate: "0.1", pay_frequency: "bi-weekly", pre_tax_deduction_items: '[{"type":"percentage","value":10},{"type":"fixed","value":100}]' } });
    expect(addUpBudgets([older]).monthlyNetIncome).toBeCloseTo(5000 - 500 - 200 - 500);
    expect(addUpBudgets([part({ incomeStreams: [stream(12000)] }), older]).annualIncome).toBe(72000);
    expect(addUpBudgets([part({ settings: { annual_salary: "12000", pre_tax_deduction_items: "not json" } })]).monthlyNetIncome).toBe(1000);
  });
});
