import { describe, expect, it } from "vitest";
import type { IncomeStream, Loan, NonCashAsset } from "../types";
import { budgetSaving, budgetSpending, loanPayments, payoff, retirementFacts, type Debt, type RetirementBudget, type RetirementFacts } from "./facts";
import { checks, earliestAge, levers, outlook, stages, waysToClose } from "./insights";
import { changedKeys, planSettings, readPlan, settingsProblem, STARTING_PLAN, type LifeEvent, type RetirementPlan } from "./plan";
import { currentAge, fullSocialSecurity, project } from "./project";
import { claimingShare, estimateSocialSecurity, requiredWithdrawal, requiredWithdrawalAge } from "./rules";

/** Nobody in particular: 50 in 2027, and nothing grows unless a test says so. */
const nothing: RetirementFacts = {
  year: 2027, birthYear: 1977, cash: 0, cards: 0, holdings: [], debts: [], lasting: [], workPay: 0, workGross: 0, takeHome: 0, budget: 0, goalFunding: 0, paycheckSaving: 0, goalSaving: 0,
};
const still: RetirementPlan = { ...STARTING_PLAN, growth: 0, cashGrowth: 0, inflation: 0, raises: 0, tax: 0, socialSecurity: "none" };
const regular = (value: number, more = {}) => ({ id: 1, budgetId: 1, name: "Brokerage", value, growth: 0, kind: "regular" as const, byName: false, property: false, ...more });
const pretax = (value: number, more = {}) => regular(value, { id: 2, name: "401(k)", kind: "pretax", ...more });
const house = (value: number, more = {}) => regular(value, { id: 3, name: "Lake house", kind: "kept", property: true, ...more });
const debt = (more: Partial<Debt> = {}): Debt => ({ id: 9, budgetId: 1, name: "Car", balance: 12_000, rate: 0, payment: 500, ends: null, assetId: null, ...more });
const event = (more: Partial<LifeEvent>): LifeEvent => ({ id: "e", type: "windfall", year: 2030, ...more });
const at = (facts: RetirementFacts, plan: RetirementPlan, age: number) => project(facts, plan).points.find((point) => point.age === age)!;

describe("required withdrawals", () => {
  it("starts at the age the law gives each birth year", () => {
    expect([1950, 1951, 1958, 1959, 1960, 1985].map(requiredWithdrawalAge)).toEqual([72, 73, 73, 73, 75, 75]);
  });
  it("uses the IRS table, where classic divides by 42 at 73 and by 5 at 90", () => {
    expect(requiredWithdrawal(26_500, 73, 1954)).toBeCloseTo(1_000);
    expect(requiredWithdrawal(24_600, 75, 1960)).toBeCloseTo(1_000);
    expect(requiredWithdrawal(12_200, 90, 1950)).toBeCloseTo(1_000);
    expect(requiredWithdrawal(6_400, 100, 1950)).toBeCloseTo(1_000);
    expect(requiredWithdrawal(2_000, 125, 1950)).toBeCloseTo(1_000);
  });
  it("asks for nothing before then", () => {
    expect(requiredWithdrawal(100_000, 74, 1960)).toBe(0);
    expect(requiredWithdrawal(100_000, 72, 1954)).toBe(0);
  });
  it("moves what isn't spent out of the account, less tax, instead of losing it", () => {
    const facts = { ...nothing, birthYear: 1952, holdings: [pretax(246_000)] };
    const plan = { ...still, retirementAge: 65, throughAge: 76, spending: 0, tax: 10 };
    const [first, second] = project(facts, plan).points;
    expect(first).toMatchObject({ age: 75, savings: 246_000, fromSavings: 0 });
    expect(first.tax).toBeCloseTo(1_000);
    expect(second.savings).toBeCloseTo(245_000);
  });
});

describe("Social Security", () => {
  it("follows the 2027 formula", () => {
    // 90% of 1,340, then 32% of the rest of 5,000.
    expect(estimateSocialSecurity(60_000, 67)).toBeCloseTo(2_377.2 * 12);
    // Above the second step, 15%. Pay past the most that counts changes nothing.
    expect(estimateSocialSecurity(120_000, 67)).toBeCloseTo(3_650.2 * 12);
    expect(estimateSocialSecurity(500_000, 67)).toBe(estimateSocialSecurity(192_300, 67));
    expect(estimateSocialSecurity(0, 67)).toBe(0);
  });
  it("never pays less for earning more, which classic does at $50,000", () => {
    const pay = Array.from({ length: 250 }, (_, step) => estimateSocialSecurity(step * 1_000, 67));
    expect(pay.every((amount, step) => !step || amount >= pay[step - 1])).toBe(true);
  });
  it("is smaller for somebody who stops before 35 years of work", () => {
    expect(estimateSocialSecurity(60_000, 57)).toBe(estimateSocialSecurity(60_000, 67));
    expect(estimateSocialSecurity(60_000, 45)).toBeLessThan(estimateSocialSecurity(60_000, 57));
  });
  it("changes with the age it starts", () => {
    expect([62, 63, 64, 65, 66, 67, 68, 70].map((age) => Math.round(claimingShare(1970, age) * 1000) / 1000)).toEqual([0.7, 0.75, 0.8, 0.867, 0.933, 1, 1.08, 1.24]);
    expect(claimingShare(1959, 62)).toBeCloseTo(0.7083, 3);
    expect(claimingShare(1954, 66)).toBe(1);
    expect(claimingShare(1970, 75)).toBe(claimingShare(1970, 70));
  });
  it("keeps up with prices once it starts, which classic's doesn't", () => {
    const facts = { ...nothing, workGross: 60_000, cash: 2_000_000 };
    const plan = { ...still, socialSecurity: "full" as const, inflation: 4, retirementAge: 67 };
    expect(at(facts, plan, 90).socialSecurity).toBeCloseTo(at(facts, plan, 67).socialSecurity);
    expect(at(facts, plan, 67).socialSecurity).toBeCloseTo(2_377.2 * 12);
  });
  it("waits for somebody who's still working, and pays more for it", () => {
    const facts = { ...nothing, workGross: 60_000 };
    const plan = { ...still, socialSecurity: "full" as const, socialSecurityAge: 62, retirementAge: 65 };
    expect(project(facts, plan).claimAge).toBe(65);
    expect(at(facts, plan, 65).socialSecurity).toBeCloseTo(2_377.2 * 12 * (1 - 24 * 5 / 900));
    expect(project(facts, { ...plan, retirementAge: 74 }).claimAge).toBe(70);
  });
  it("takes the cut from 2033 on when asked", () => {
    const facts = { ...nothing, birthYear: 1962, workGross: 60_000 };
    const plan = { ...still, socialSecurity: "reduced" as const, retirementAge: 65, socialSecurityAge: 67 };
    expect(at(facts, plan, 70).socialSecurity / at(facts, plan, 71).socialSecurity).toBeCloseTo(100 / 78);
  });
  it("isn't added twice for somebody whose budget already has it", () => {
    const facts = { ...nothing, workGross: 60_000, lasting: [{ name: "Social Security", monthly: 2_000, assetId: null, socialSecurity: true }] };
    expect(fullSocialSecurity(facts, { ...still, socialSecurity: "full" })).toBe(0);
  });
});

describe("getting to retirement", () => {
  it("adds a year of saving at the end of each year, with raises", () => {
    const plan = { ...still, saving: 1_000, raises: 10, retirementAge: 53 };
    const points = project(nothing, plan).points;
    expect(points.slice(0, 4).map(({ savings }) => Math.round(savings))).toEqual([0, 12_000, 25_200, 39_720]);
    expect(points[3]).toMatchObject({ age: 53, retired: true, saved: 0 });
  });
  it("grows each thing at its own rate, or the general one when it has none", () => {
    const facts = { ...nothing, cash: 1_000, holdings: [regular(1_000, { growth: 10 }), pretax(1_000, { growth: null })] };
    expect(at(facts, { ...still, growth: 5, cashGrowth: 1 }, 51).savings).toBeCloseTo(1_010 + 1_100 + 1_050);
  });
  it("counts a windfall once, and doesn't repeat it every year as classic does", () => {
    const plan = { ...still, saving: 100, events: [event({ year: 2028, amount: 50_000 })] };
    const points = project(nothing, plan).points;
    expect(points.slice(1, 5).map(({ savings }) => savings)).toEqual([1_200, 52_400, 53_600, 54_800]);
  });
  it("takes a one-time expense out of savings before retirement too", () => {
    const plan = { ...still, events: [event({ type: "one_time_expense", year: 2028, amount: 30_000 })] };
    expect(at({ ...nothing, cash: 100_000 }, plan, 52).savings).toBe(70_000);
    expect(project({ ...nothing, cash: 10_000 }, plan).runsOut).toBe(51);
  });
  it("pays off cards first", () => expect(at({ ...nothing, cash: 1_000, cards: 4_000, holdings: [regular(10_000)] }, still, 51).savings).toBe(7_000));
  it("leaves a home out until it's sold, then pays off its loan", () => {
    const facts = { ...nothing, holdings: [house(300_000)], debts: [debt({ balance: 60_000, payment: 1_000, assetId: 3 })] };
    expect(at(facts, still, 55).savings).toBe(0);
    const sold = { ...still, events: [event({ type: "liquidation", year: 2029, assetId: 3 })] };
    // Two years of payments leave 36,000 owed.
    expect(at(facts, sold, 53).savings).toBe(264_000);
  });
  it("stops the income that came with something sold", () => {
    const facts = { ...nothing, holdings: [house(100_000)], lasting: [{ name: "Rent", monthly: 1_000, assetId: 3, socialSecurity: false }] };
    const plan = { ...still, retirementAge: 50, spending: 1_000 };
    expect(at(facts, plan, 60)).toMatchObject({ otherIncome: 12_000, fromSavings: 0 });
    expect(at(facts, { ...plan, events: [event({ type: "liquidation", year: 2030, assetId: 3 })] }, 60)).toMatchObject({ otherIncome: 0, fromSavings: 12_000 });
  });
  it("can put a loan's payment toward saving once it's gone", () => {
    const facts = { ...nothing, debts: [debt()] };
    expect(at(facts, still, 55).savings).toBe(0);
    // Paid off after two years, then 6,000 a year.
    expect(at(facts, { ...still, savePaidOffLoans: true }, 55).savings).toBe(18_000);
  });
  it("leaves out what they don't want counted", () => expect(at({ ...nothing, holdings: [regular(5_000)] }, { ...still, excluded: [1] }, 51).savings).toBe(0));
});

describe("living on it", () => {
  const plan = { ...still, retirementAge: 50, spending: 1_000 };
  it("runs out the first year it can't pay for", () => {
    const { points, runsOut, margin } = project({ ...nothing, cash: 30_000 }, { ...plan, throughAge: 55 });
    expect(points.map(({ savings }) => savings)).toEqual([30_000, 18_000, 6_000, 0, 0, 0]);
    expect(runsOut).toBe(52);
    expect(margin).toBe(30_000 - 6 * 12_000);
  });
  it("covers the last year, and not one more", () => {
    expect(project({ ...nothing, cash: 72_000 }, { ...plan, throughAge: 55 })).toMatchObject({ runsOut: null, margin: 0 });
    expect(project({ ...nothing, cash: 71_000 }, { ...plan, throughAge: 55 }).runsOut).toBe(55);
  });
  it("spends cash, then regular investments, then pre-tax money with its tax", () => {
    const facts = { ...nothing, birthYear: 1965, cash: 12_000, holdings: [pretax(50_000), regular(12_000)] };
    const points = project(facts, { ...plan, tax: 20 }).points;
    expect(points.slice(0, 4).map(({ savings }) => savings)).toEqual([74_000, 62_000, 50_000, 35_000]);
    expect(points[2]).toMatchObject({ fromSavings: 12_000, tax: 3_000 });
  });
  it("adds 10% to pre-tax money taken out before 59½", () => {
    const facts = { ...nothing, holdings: [pretax(1_000_000)] };
    expect(at(facts, { ...plan, tax: 15 }, 59).tax).toBeCloseTo((12_000 / 0.75) * 0.25);
    expect(at(facts, { ...plan, tax: 15 }, 60).tax).toBeCloseTo((12_000 / 0.85) * 0.15);
  });
  it("keeps spending level in today's dollars, while a loan payment stays what it is", () => {
    const facts = { ...nothing, cash: 1_000_000, debts: [debt({ balance: 120_000 })] };
    const first = at(facts, { ...plan, inflation: 5 }, 50), later = at(facts, { ...plan, inflation: 5 }, 55);
    expect(first).toMatchObject({ living: 12_000, loans: 6_000 });
    expect(later.living).toBeCloseTo(12_000);
    expect(later.loans).toBeCloseTo(6_000 / 1.05 ** 5);
    expect(at(facts, { ...plan, inflation: 5 }, 71).loans).toBe(0);
  });
  it("saves income above spending", () => expect(at(nothing, { ...plan, otherIncome: 20_000 }, 51).savings).toBe(8_000));
  it("switches to new spending from its year on, with loans already in it", () => {
    const facts = { ...nothing, cash: 1_000_000, debts: [debt({ balance: 60_000 })] };
    const change = { ...plan, events: [event({ type: "expense_change", year: 2032, amount: 30_000 })] };
    expect([54, 55, 61].map((age) => { const { living, loans } = at(facts, change, age); return living + loans; })).toEqual([18_000, 30_000, 24_000]);
  });
  it("uses a change saved before retirement only until spending is set here", () => {
    const plans = { ...still, retirementAge: 60, events: [event({ type: "expense_change", year: 2030, amount: 24_000 })] };
    const facts = { ...nothing, budget: 5_000, cash: 1_000_000 };
    expect(at(facts, plans, 60).living).toBe(24_000);
    expect(at(facts, { ...plans, spending: 3_000 }, 60).living).toBe(36_000);
  });
});

describe("loans", () => {
  it("ends when it's paid off", () => {
    expect(payoff(debt(), 2027, 4)).toEqual({ owed: [12_000, 6_000, 0, 0], paid: [6_000, 6_000, 0, 0], clear: 2029 });
  });
  it("goes by the payoff date when there is one, since a payment can have taxes and insurance in it", () => {
    const { paid, clear } = payoff(debt({ balance: 100_000, rate: 5, payment: 3_000, ends: 2031 }), 2027, 8)!;
    expect(paid.slice(0, 6)).toEqual([36_000, 36_000, 36_000, 36_000, 36_000, 0]);
    expect(clear).toBe(2032);
  });
  it("works out a payment from the date, and gives up without either", () => {
    expect(payoff(debt({ balance: 60_000, payment: null, ends: 2031 }), 2027, 1)!.paid[0]).toBeCloseTo(12_000);
    expect(payoff(debt({ payment: null }), 2027, 5)).toBeNull();
  });
  it("never ends when the payment doesn't cover the interest", () => expect(payoff(debt({ balance: 100_000, rate: 12, payment: 900 }), 2027, 40)!.clear).toBeNull());
});

const stream = (more: Partial<IncomeStream> = {}) => ({ id: 1, name: "Acme", annual_income: 96_000, tax_rate: 0.2, pay_frequency: "monthly", include_extra_paychecks: false, include_in_budget: true, pre_tax_deduction_items: [], ...more }) as unknown as IncomeStream;
const asset = (more: Partial<NonCashAsset> = {}) => ({ id: 1, budgetId: 1, name: "Brokerage", asset_type: "investment", current_value: 1_000, estimated_return_percentage: 5, is_rmd_qualified: false, is_liquid: true, ...more }) as NonCashAsset;
const budget = (more: Partial<RetirementBudget> = {}): RetirementBudget => ({ id: 1, name: "Home", accounts: [], assets: [], loans: [], creditCards: [], categories: [], incomeStreams: [], goals: [], settings: {}, ...more });

describe("what the budget knows", () => {
  it("leaves goals and loan payments out of living costs", () => {
    const facts = retirementFacts([budget({
      categories: [{ monthly_amount: 4_000, is_system: false, is_buffer: false }, { monthly_amount: 500, is_system: false, is_buffer: false, is_goal: true }, { monthly_amount: 900, is_system: true }],
      loans: [{ id: 1, name: "Car", balance: 9_000, minimum_payment: 300, interest_rate: 4, include_in_net_worth: true }, { id: 2, name: "Old", balance: 0, minimum_payment: 100, include_in_net_worth: true }] as Loan[],
    })], 1977, 2027);
    expect([facts.budget, facts.goalFunding, loanPayments(facts), budgetSpending(facts)]).toEqual([4_500, 500, 300, 3_700]);
  });
  it("finds retirement saving in a paycheck and in goals", () => {
    const facts = retirementFacts([budget({
      incomeStreams: [stream({ pre_tax_deduction_items: [{ id: "a", name: "401(k)", type: "percentage", value: 10 }, { id: "b", name: "Health insurance", type: "fixed", value: 200 }] as IncomeStream["pre_tax_deduction_items"] })],
      goals: [{ purpose: "retirement", monthly_contribution: 250, status: "active" }, { purpose: "purchase", monthly_contribution: 90, status: "active" }, { purpose: "retirement", monthly_contribution: 70, status: "paused" }],
    })], 1977, 2027);
    expect([facts.paycheckSaving, facts.goalSaving]).toEqual([800, 250]);
    // Classic's share of what's left over still counts.
    expect(budgetSaving({ ...facts, takeHome: 5_000, budget: 4_000 }, 20)).toBe(1_250);
  });
  it("knows which accounts are pre-tax, and which things are only worth something once they're sold", () => {
    const kinds = retirementFacts([budget({ assets: [
      asset({ id: 1 }), asset({ id: 2, name: "Acme 401(k)" }), asset({ id: 3, name: "Roth IRA" }), asset({ id: 4, name: "Roth 401k" }), asset({ id: 5, name: "Rollover IRA", estimated_return_percentage: 0 }),
      asset({ id: 6, name: "Old plan", is_rmd_qualified: true }), asset({ id: 7, name: "House", asset_type: "real_estate", is_liquid: false, estimated_return_percentage: 0 }),
    ] })], 1977, 2027).holdings.map(({ kind, byName, growth }) => [kind, byName, growth]);
    expect(kinds).toEqual([["regular", false, 5], ["pretax", true, 5], ["regular", false, 5], ["regular", false, 5], ["pretax", true, null], ["pretax", false, 5], ["kept", false, 0]]);
  });
  it("keeps a pension and rent going, and counts only work toward Social Security", () => {
    const facts = retirementFacts([budget({ incomeStreams: [stream(), stream({ id: 2, name: "State pension", annual_income: 12_000, tax_rate: 0 }), stream({ id: 3, name: "Rent", annual_income: 24_000, tax_rate: 0, linked_non_cash_asset_id: 7 }), stream({ id: 4, name: "Side job", include_in_budget: false })] })], 1977, 2027);
    expect(facts.lasting.map(({ name, monthly, assetId }) => [name, monthly, assetId])).toEqual([["State pension", 1_000, null], ["Rent", 2_000, 7]]);
    expect([facts.workGross, facts.workPay, facts.takeHome]).toEqual([96_000, 6_400, 9_400]);
  });
  it("adds up budgets", () => {
    const facts = retirementFacts([budget({ accounts: [{ balance: 100, include_in_totals: true }, { balance: 50, include_in_totals: false }] as never }), budget({ id: 2, assets: [asset()], settings: { annual_income: "60000", tax_rate: "0.1" } })], 1977, 2027);
    expect([facts.cash, facts.holdings.length, facts.workGross, facts.workPay]).toEqual([100, 1, 60_000, 4_500]);
  });
});

describe("the answers", () => {
  const facts: RetirementFacts = { ...nothing, cash: 20_000, holdings: [pretax(350_000, { growth: null }), house(300_000)], debts: [debt({ balance: 12_000, payment: 400 })], workPay: 6_000, workGross: 96_000, takeHome: 6_000, budget: 5_400, paycheckSaving: 800 };
  const plan: RetirementPlan = { ...STARTING_PLAN, spending: 4_200 };
  it("gives a later age when markets do worse", () => {
    const { earliest } = outlook(facts, plan);
    expect(earliest!.expected).toBeGreaterThan(50);
    expect(earliest!.cautious).toBeGreaterThan(earliest!.expected!);
    // One year younger really doesn't last.
    expect(project(facts, { ...plan, retirementAge: earliest!.expected! - 1 }).runsOut).not.toBeNull();
  });
  it("calls it on track only when a bad run lasts too", () => {
    const { expected, cautious } = outlook(facts, plan).earliest!;
    const standing = (retirementAge: number) => outlook(facts, { ...plan, retirementAge }).standing;
    expect([standing(expected! - 1), standing(expected!), standing(cautious!)]).toEqual(["short", "tight", "on-track"]);
  });
  it("finds the smallest change that closes a gap", () => {
    const early = { ...plan, retirementAge: earliestAge(facts, plan)! - 3 };
    const { later, save, spend } = waysToClose(facts, early);
    expect(later).toBe(early.retirementAge + 3);
    const lasts = (change: Partial<RetirementPlan>) => project(facts, { ...early, ...change }).runsOut === null;
    expect([lasts({ saving: 800 + save! }), lasts({ saving: 800 + save! - 10 })]).toEqual([true, false]);
    expect([lasts({ spending: 4_200 - spend! }), lasts({ spending: 4_200 - spend! + 10 })]).toEqual([true, false]);
  });
  it("doesn't suggest living on less than half", () => {
    const empty = { ...nothing, birthYear: 1990 };
    expect(waysToClose(empty, { ...still, retirementAge: 67, throughAge: 95, spending: 3_000 }).spend).toBeNull();
  });
  it("ranks by years until they could retire, then how long it lasts, then dollars, and never lists one that does nothing", () => {
    const found = levers(facts, plan, outlook(facts, plan));
    const kinds = found.map(({ effect }) => effect.kind), order = ["retire", "lasts", "left"];
    expect(kinds).toEqual([...kinds].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    for (const kind of order) {
      const sizes = found.filter(({ effect }) => effect.kind === kind).map(({ effect }) => Math.abs(effect.kind === "left" ? effect.amount : effect.years));
      expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
      expect(sizes).not.toContain(0);
    }
    expect(found.find(({ id }) => id === "leftover")).toMatchObject({ amount: 600, theirs: true, change: { saving: 1_400 } });
    expect(found.find(({ id }) => id === "loan")).toMatchObject({ amount: 400, name: "Car" });
    expect(found.find(({ id }) => id === "sell")).toMatchObject({ name: "Lake house" });
    for (const id of ["benefit-cut", "prices", "longer"]) {
      const { theirs, effect } = found.find((lever) => lever.id === id)!;
      expect([theirs, effect.kind === "left" ? effect.amount < 0 : effect.years < 0]).toEqual([false, true]);
    }
  });
  it("leaves out living longer when the money would still last", () => {
    const rich = { ...facts, cash: 9_000_000 };
    expect(levers(rich, plan, outlook(rich, plan)).map(({ id }) => id)).not.toContain("longer");
    // Enough for the plan, but not for five more years.
    const tight = { ...nothing, birthYear: 1957, cash: 260_000 }, through = { ...still, retirementAge: 65, throughAge: 95, spending: 800 };
    expect(project(tight, through).runsOut).toBeNull();
    expect(levers(tight, through, outlook(tight, through)).find(({ id }) => id === "longer")?.effect).toEqual({ kind: "lasts", years: -4, always: true });
  });
  it("doesn't tell somebody who's retired to save or work longer", () => {
    const done = { ...facts, birthYear: 1955, workPay: 0 };
    const ids = levers(done, plan, outlook(done, plan)).map(({ id }) => id);
    expect(outlook(done, plan).earliest).toBeNull();
    for (const id of ["save", "leftover", "later", "loan", "claim"]) expect(ids).not.toContain(id);
    expect(waysToClose(done, plan)).toMatchObject({ later: null, save: null });
  });
  it("still says when somebody with a job could retire while they try stopping now", () => {
    const now = { ...plan, retirementAge: currentAge(facts) };
    expect(outlook(facts, now).earliest).toEqual(outlook(facts, plan).earliest);
  });
  it("cuts Social Security that's already coming in, and nothing else", () => {
    const collecting = { ...nothing, birthYear: 1955, cash: 500_000, lasting: [{ name: "Social Security", monthly: 2_000, assetId: null, socialSecurity: true }, { name: "Pension", monthly: 1_000, assetId: null, socialSecurity: false }] };
    const retired = { ...still, retirementAge: 65, throughAge: 90, spending: 4_000 };
    const at = (level: RetirementPlan["socialSecurity"], year: number) => project(collecting, { ...retired, socialSecurity: level }).points.find((point) => point.year === year)!;
    expect([at("full", 2040).socialSecurity, at("full", 2040).otherIncome]).toEqual([24_000, 12_000]);
    expect([at("reduced", 2032).socialSecurity, at("reduced", 2033).socialSecurity, at("reduced", 2033).otherIncome].map(Math.round)).toEqual([24_000, 18_720, 12_000]);
    // "None" is how somebody in classic keeps it from being counted twice.
    expect(at("none", 2040).socialSecurity).toBe(24_000);
    expect(levers(collecting, { ...retired, socialSecurity: "full" }, outlook(collecting, { ...retired, socialSecurity: "full" })).find(({ id }) => id === "benefit-cut")?.effect.kind).toBeDefined();
  });
  it("shows the months that look different", () => {
    const early = project({ ...facts, debts: [debt({ balance: 60_000, payment: 300 })] }, { ...plan, retirementAge: 62, socialSecurityAge: 67 });
    expect(stages(early).map(({ why, point }) => [why, point.age])).toEqual([["retired", 62], ["social-security", 67]]);
    expect(stages(project(facts, { ...plan, retirementAge: 67 })).map(({ why, point }) => [why, point.age])).toEqual([["retired", 67], ["later", 85]]);
  });
  it("adds up: what comes in covers what goes out, until the money's gone", () => {
    for (const { retired, living, loans, oneTime, socialSecurity, otherIncome, fromSavings, tax, unmet, age } of project(facts, { ...plan, retirementAge: 58 }).points.filter((point) => point.retired)) {
      const benefitTax = socialSecurity * 0.85 * 0.12;
      if (socialSecurity + otherIncome - benefitTax < living + loans) expect([age, Math.round(socialSecurity + otherIncome - benefitTax + fromSavings + unmet)]).toEqual([age, Math.round(living + loans + oneTime)]);
      expect(retired && tax >= benefitTax - 0.01).toBe(true);
    }
  });
});

describe("what to check", () => {
  const ids = (facts: RetirementFacts, plan = STARTING_PLAN, spending: { monthly: number; months: number } | null = null) => checks(facts, plan, spending).map(({ id }) => id);
  it("points out what's missing", () => {
    expect(ids(nothing)).toEqual(["no-savings", "no-pay"]);
    expect(ids({ ...nothing, workGross: 1, holdings: [pretax(1, { growth: null, byName: true })], debts: [debt({ payment: null })], takeHome: 10, budget: 20 }, { ...STARTING_PLAN, retirementAge: 60 })).toEqual(["no-payment", "over-budget", "no-growth", "by-name", "insurance"]);
  });
  it("compares the plan with what was really spent, until somebody decides", () => {
    const facts = { ...nothing, workGross: 1, holdings: [pretax(1)], takeHome: 9_000, budget: 5_000, goalFunding: 500 };
    expect(ids(facts, STARTING_PLAN, { monthly: 5_400, months: 6 })).toEqual(["spending"]);
    expect(ids(facts, STARTING_PLAN, { monthly: 4_700, months: 6 })).toEqual([]);
    expect(ids(facts, { ...STARTING_PLAN, spending: 4_000 }, { monthly: 5_400, months: 6 })).toEqual([]);
  });
  it("asks about pay that carries on past the retirement age", () => expect(ids({ ...nothing, birthYear: 1957, holdings: [pretax(1)], workGross: 50_000, workPay: 3_000 })).toEqual(["still-working"]));
});

describe("saved plans", () => {
  const classic = { forecast_age: 88, income_growth_rate: 2, savings_rate: 35, retirement_savings_rate: 0, retirement_age: 63, social_security_start_age: 65, social_security_benefit_level: "half", other_retirement_income: 9_000, inflation_rate: 4, rmd_age: 73, timeline_events: [{ id: "event-1", type: "windfall", year: 2035, amount: 10_000, description: "Gift" }], repeatable_events: [] };
  it("opens one made in classic", () => {
    expect(readPlan(classic)).toEqual({ ...STARTING_PLAN, throughAge: 88, raises: 2, leftoverSaved: 35, retirementAge: 63, socialSecurityAge: 65, socialSecurity: "half", otherIncome: 9_000, inflation: 4, events: classic.timeline_events });
  });
  it("starts fresh without one, and reads back whatever it saves", () => {
    expect(readPlan(null)).toBe(STARTING_PLAN);
    const changed: RetirementPlan = { ...STARTING_PLAN, retirementAge: 61, spending: 4_100, saving: 0, socialSecurity: "reduced", socialSecurityAmount: 30_000, excluded: [4], savePaidOffLoans: true, events: [event({ amount: 5 })] };
    const saved = planSettings(null, changed);
    expect(settingsProblem(saved)).toBeNull();
    expect(readPlan(saved)).toEqual(changed);
  });
  it("saves only what changed, so classic's other settings stay", () => {
    const before = readPlan(classic), after = { ...before, retirementAge: 65, socialSecurity: "reduced" as const };
    expect(changedKeys(before, after)).toEqual(["retirementAge", "socialSecurity"]);
    expect(planSettings(before, after)).toEqual({ retirement_age: 65, social_security_benefit_level: "full", social_security_reduced: true });
    // Somebody then picks half in classic, which knows nothing about the smaller cut.
    expect(readPlan({ ...classic, social_security_benefit_level: "half", social_security_reduced: true }).socialSecurity).toBe("half");
  });
  it("gets through nonsense", () => {
    expect(readPlan({ retirement_age: "65", forecast_age: null, timeline_events: [null, { id: 1 }, "x"], excluded_asset_ids: ["a"], inflation_rate: Number.NaN })).toEqual({ ...STARTING_PLAN, throughAge: 90, leftoverSaved: 20, inflation: 4 });
  });
  it("refuses what it shouldn't save", () => {
    for (const bad of [null, [], {}, { retirement_age: 12 }, { retirement_age: 60.5 }, { retirement_age: "60" }, { rmd_age: 73 }, { anything: 1 }, { inflation_rate: 90 }, { social_security_benefit_level: "most" }, { excluded_asset_ids: ["1"] }, { timeline_events: [{ id: "a", type: "windfall", year: 2030 }] }, { timeline_events: [{ id: "a", type: "liquidation", year: 2030 }] }, { save_paid_off_loans: 1 }])
      expect(settingsProblem(bad), JSON.stringify(bad)).toEqual(expect.any(String));
    expect(settingsProblem({ retirement_monthly_spending: null, retirement_monthly_saving: 0 })).toBeNull();
  });
});
