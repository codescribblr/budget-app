import { describe, expect, it } from "vitest";
import type { IncomeStream, Loan, NonCashAsset } from "../types";
import { budgetSaving, budgetSpending, loanPayments, payoff, retirementFacts, type Debt, type Holding, type RetirementBudget, type RetirementFacts } from "./facts";
import { checks, earliestAge, levers, milestones, outlook, salesToLast, standpoints, typicalMonth, waysToClose } from "./insights";
import { changedKeys, planSettings, readPlan, settingsProblem, STARTING_PLAN, type LifeEvent, type RetirementPlan } from "./plan";
import { confirmed, currentAge, fullSocialSecurity, livingAfter, project, rentalCosts, runsOutAt, spendingChange, type YearPoint } from "./project";
import { claimingShare, estimateSocialSecurity, healthPremium, requiredWithdrawal, requiredWithdrawalAge } from "./rules";
import { saleTerms, sell } from "./sale";

/** Nobody in particular: 50 in 2027, and nothing grows, costs or gets taxed unless a test says so. */
const nothing: RetirementFacts = {
  year: 2027, birthYear: 1977, cash: 0, cards: 0, holdings: [], debts: [], lasting: [], workPay: 0, workGross: 0, takeHome: 0, budget: 0, goalFunding: 0, rentalCosts: 0, rentalPlan: 0, paycheckSaving: 0, goalSaving: 0,
};
const still: RetirementPlan = { ...STARTING_PLAN, growth: 0, cashGrowth: 0, inflation: 0, raises: 0, tax: 0, socialSecurity: "none", growthLimit: 15, sellingCosts: 0, gainsTax: 0 };
const regular = (value: number, more: Partial<Holding> = {}): Holding => ({ id: 1, budgetId: 1, name: "Brokerage", value, growth: 0, kind: "regular", byName: false, taxFree: false, aside: null, use: null, costs: 0, borrowed: 0, ...more });
const pretax = (value: number, more: Partial<Holding> = {}) => regular(value, { id: 2, name: "401(k)", kind: "pretax", ...more });
const house = (value: number, more: Partial<Holding> = {}) => regular(value, { id: 3, name: "Lake house", kind: "thing", use: "other", ...more });
const debt = (more: Partial<Debt> = {}): Debt => ({ id: 9, budgetId: 1, name: "Car", balance: 12_000, rate: 0, payment: 500, months: null, escrow: 0, assetId: null, ...more });
const event = (more: Partial<LifeEvent>): LifeEvent => ({ id: "e", type: "windfall", year: 2030, ...more });
const at = (facts: RetirementFacts, plan: RetirementPlan, age: number) => project(facts, plan).points.find((point) => point.age === age)!;
/** Money to live on, wherever it is. */
const money = ({ own }: YearPoint) => own.spendable + own.retirement;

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
    expect([first.age, money(first), first.from.spendable]).toEqual([75, 246_000, 0]);
    expect(first.costs.tax).toBeCloseTo(1_000);
    expect(first.from.retirement).toBeCloseTo(1_000);
    expect([money(second), second.own.spendable].map(Math.round)).toEqual([245_000, 9_000]);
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
    expect(at(facts, plan, 90).from.socialSecurity).toBeCloseTo(at(facts, plan, 67).from.socialSecurity);
    expect(at(facts, plan, 67).from.socialSecurity).toBeCloseTo(2_377.2 * 12);
  });
  it("waits for somebody who's still working, and pays more for it", () => {
    const facts = { ...nothing, workGross: 60_000 };
    const plan = { ...still, socialSecurity: "full" as const, socialSecurityAge: 62, retirementAge: 65 };
    expect(project(facts, plan).claimAge).toBe(65);
    expect(at(facts, plan, 65).from.socialSecurity).toBeCloseTo(2_377.2 * 12 * (1 - 24 * 5 / 900));
    expect(project(facts, { ...plan, retirementAge: 74 }).claimAge).toBe(70);
  });
  it("takes the cut from 2033 on when asked", () => {
    const facts = { ...nothing, birthYear: 1962, workGross: 60_000 };
    const plan = { ...still, socialSecurity: "reduced" as const, retirementAge: 65, socialSecurityAge: 67 };
    expect(at(facts, plan, 70).from.socialSecurity / at(facts, plan, 71).from.socialSecurity).toBeCloseTo(100 / 78);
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
    expect(points.slice(0, 4).map((point) => Math.round(money(point)))).toEqual([0, 12_000, 25_200, 39_720]);
    expect(points[3]).toMatchObject({ age: 53, retired: true, saved: 0 });
  });
  it("grows each thing at its own rate, or the general one when it has none", () => {
    const facts = { ...nothing, cash: 1_000, holdings: [regular(1_000, { growth: 10 }), pretax(1_000, { growth: null })] };
    expect(money(at(facts, { ...still, growth: 5, cashGrowth: 1 }, 51))).toBeCloseTo(1_010 + 1_100 + 1_050);
  });
  it("doesn't count on more growth than the limit, unless everything is expected to beat it", () => {
    const facts = { ...nothing, holdings: [pretax(1_000, { growth: 10 })] };
    expect(money(at(facts, { ...still, growthLimit: 7 }, 51))).toBeCloseTo(1_070);
    expect(money(at(facts, { ...still, growthLimit: 7, growth: 9 }, 51))).toBeCloseTo(1_090);
    expect(money(at(facts, still, 51))).toBeCloseTo(1_100);
  });
  it("taxes what regular investments earn each year, but not in a retirement or Roth account", () => {
    const after = (holding: Holding) => money(at({ ...nothing, holdings: [holding] }, { ...still, gainsTax: 15 }, 51));
    expect([after(regular(1_000, { growth: 10 })), after(regular(1_000, { growth: 10, taxFree: true })), after(pretax(1_000, { growth: 10 })), after(regular(1_000, { growth: -10 }))].map(Math.round)).toEqual([1_085, 1_100, 1_100, 900]);
  });
  it("counts a windfall once, and doesn't repeat it every year as classic does", () => {
    const plan = { ...still, saving: 100, events: [event({ year: 2028, amount: 50_000 })] };
    expect(project(nothing, plan).points.slice(0, 5).map(money)).toEqual([0, 51_200, 52_400, 53_600, 54_800]);
  });
  it("takes a one-time expense out of savings before retirement too", () => {
    const plan = { ...still, events: [event({ type: "one_time_expense", year: 2028, amount: 30_000 })] };
    expect(money(at({ ...nothing, cash: 100_000 }, plan, 52))).toBe(70_000);
  });
  it("borrows what savings can't cover while there's a job, pays it back from saving, and doesn't call that running out", () => {
    const facts = { ...nothing, cash: 10_000, holdings: [pretax(50_000)] }, plan = { ...still, saving: 1_000, retirementAge: 60, throughAge: 60, spending: 0, events: [event({ type: "one_time_expense", year: 2027, amount: 30_000 })] };
    const { points, runsOut } = project(facts, plan);
    expect(points[0].from).toMatchObject({ spendable: 10_000, retirement: 0, unmet: 20_000 });
    expect(points.slice(1, 4).map(({ own }) => [own.spendable, own.debts])).toEqual([[0, 8_000], [4_000, 0], [16_000, 0]]);
    expect(runsOut).toBeNull();
    // Nobody who stops still owing can leave it there.
    expect(project(facts, { ...plan, saving: 0, holdings: [] } as RetirementPlan).points.at(-1)!.costs.oneTime).toBe(20_000);
  });
  it("pays off cards first", () => expect(money(at({ ...nothing, cash: 1_000, cards: 4_000, holdings: [regular(10_000)] }, still, 51))).toBe(7_000));
  it("leaves out what they don't want counted", () => {
    const own = at({ ...nothing, holdings: [regular(5_000)] }, { ...still, excluded: [1] }, 51).own;
    expect(own).toMatchObject({ spendable: 0, leftOut: 5_000, netWorth: 5_000 });
  });
  it("leaves out the kids' money and what's hard to cash in, until they say it counts", () => {
    const facts = { ...nothing, holdings: [regular(5_000, { aside: "others" }), pretax(2_000, { aside: "locked" })] };
    expect(at(facts, still, 51).own).toMatchObject({ spendable: 0, retirement: 0, leftOut: 7_000 });
    expect(at(facts, { ...still, included: [1, 2] }, 51).own).toMatchObject({ spendable: 5_000, retirement: 2_000, leftOut: 0 });
  });
  it("can put a loan's payment toward saving once it's gone, but not the taxes and insurance in it", () => {
    const facts = { ...nothing, debts: [debt()] };
    expect(money(at(facts, still, 55))).toBe(0);
    // Paid off after two years, then 6,000 a year.
    expect(money(at(facts, { ...still, savePaidOffLoans: true }, 55))).toBe(18_000);
    expect(money(at({ ...nothing, debts: [debt({ months: 24, payment: 600, escrow: 100 })] }, { ...still, savePaidOffLoans: true }, 55))).toBe(18_000);
  });
  it("shows pay covering what rent doesn't, and savings covering one-time costs", () => {
    const facts = { ...nothing, budget: 3_000, cash: 50_000, workPay: 4_000, lasting: [{ name: "Rent", monthly: 1_000, assetId: 3, socialSecurity: false }] };
    const { costs, from } = at(facts, { ...still, events: [event({ type: "one_time_expense", year: 2027, amount: 6_000 })] }, 50);
    expect([costs.living, costs.oneTime, costs.total]).toEqual([36_000, 6_000, 42_000]);
    expect(from).toMatchObject({ pay: 24_000, steady: 12_000, spendable: 6_000, unmet: 0 });
  });
});

describe("what they'd own", () => {
  const facts = { ...nothing, cash: 20_000, cards: 5_000, holdings: [regular(30_000), pretax(40_000), house(300_000), regular(8_000, { id: 4, name: "Kids", aside: "others" }), house(20_000, { id: 5, name: "Truck", use: null })], debts: [debt({ id: 7, balance: 100_000, payment: 0, assetId: 3 }), debt({ id: 8, balance: 25_000, payment: 0, assetId: 5 }), debt({ id: 9, balance: 3_000, payment: 0 })] };
  it("keeps what they can spend apart from what they'd have to sell first", () => {
    // The truck is worth less than its loan, so the difference is a debt.
    expect(project(facts, still).today).toEqual({ spendable: 45_000, retirement: 40_000, property: 200_000, leftOut: 8_000, debts: 8_000, netWorth: 285_000 });
  });
  it("is the sum of its parts every year, in today's dollars", () => {
    for (const { own } of project(facts, { ...STARTING_PLAN, retirementAge: 60, spending: 2_000 }).points)
      expect(own.netWorth).toBeCloseTo(own.spendable + own.retirement + own.property + own.leftOut - own.debts);
    expect(at({ ...nothing, holdings: [house(100_000)] }, { ...still, inflation: 3 }, 60).own.property).toBeCloseTo(100_000 / 1.03 ** 10);
  });
});

describe("selling something", () => {
  const terms = { use: "rental" as const, paid: 150_000, guessed: false, bought: 2017 };
  const plan = { ...still, sellingCosts: 8, gainsTax: 15 };
  it("takes off selling costs, the loan, and tax on the gain", () => {
    // Ten years of write-offs: 80% of 150,000 over 27.5 years. They're taxed at 25%, and the rest of the gain at 15%.
    const written = (150_000 * 0.8 * 10) / 27.5;
    const sale = sell(house(300_000, { use: "rental" }), terms, 300_000, 50_000, 2027, plan);
    expect(sale.fees).toBe(24_000);
    expect(sale.tax).toBeCloseTo(written * 0.25 + 126_000 * 0.15);
    expect(sale.kept).toBeCloseTo(300_000 - 24_000 - 50_000 - sale.tax);
  });
  it("leaves $250,000 of gain on a home untaxed for each person", () => {
    const home = { use: "home" as const, paid: 200_000, guessed: false, bought: 2010 }, tax = (people: number) => sell(house(600_000), home, 600_000, 0, 2027, { ...plan, people }).tax;
    expect([tax(1), tax(2)]).toEqual([(600_000 - 48_000 - 200_000 - 250_000) * 0.15, 0]);
    // The same place as a second home gets no such break.
    expect(sell(house(600_000), { ...home, use: "other" }, 600_000, 0, 2027, plan).tax).toBeCloseTo(352_000 * 0.15);
  });
  it("owes nothing on a loss, or on a car nobody gave a price for", () => {
    expect(sell(house(100_000), { use: "other", paid: 120_000, guessed: false, bought: 2020 }, 100_000, 0, 2027, plan).tax).toBe(0);
    expect(sell(house(20_000, { use: null }), saleTerms(house(20_000, { use: null }), undefined, 2027), 20_000, 0, 2027, plan)).toMatchObject({ fees: 0, tax: 0, kept: 20_000 });
  });
  it("guesses what they paid only when they haven't said", () => {
    expect(saleTerms(house(300_000), undefined, 2027)).toMatchObject({ paid: 150_000, guessed: true, bought: 2017 });
    expect(saleTerms(house(300_000, { borrowed: 220_000 }), undefined, 2027).paid).toBe(220_000);
    expect(saleTerms(house(300_000, { borrowed: 900_000 }), undefined, 2027).paid).toBe(300_000);
    expect(saleTerms(house(300_000), event({ paid: 90_000, bought: 2001, use: "home" }), 2027)).toEqual({ use: "home", paid: 90_000, guessed: false, bought: 2001 });
  });
  it("isn't money until then, and then pays off its loan", () => {
    const facts = { ...nothing, holdings: [house(300_000)], debts: [debt({ balance: 60_000, payment: 1_000, assetId: 3 })] };
    expect(at(facts, still, 55).own).toMatchObject({ spendable: 0, property: 300_000 });
    const sold = { ...still, events: [event({ type: "liquidation", year: 2029, assetId: 3 })] };
    // Two years of payments leave 36,000 owed.
    expect(at(facts, sold, 52)).toMatchObject({ own: { spendable: 264_000, property: 0, debts: 0 }, sales: [{ name: "Lake house", price: 300_000, loan: 36_000, kept: 264_000 }] });
    expect(at(facts, sold, 53).costs.loans).toBe(0);
  });
  it("has to be paid for when the loan is bigger than the price", () => {
    const facts = { ...nothing, cash: 50_000, holdings: [house(100_000)], debts: [debt({ balance: 120_000, payment: 0, assetId: 3 })] };
    const point = at(facts, { ...still, events: [event({ type: "liquidation", year: 2027, assetId: 3 })] }, 50);
    expect([point.costs.oneTime, point.from.spendable, money(at(facts, { ...still, events: [event({ type: "liquidation", year: 2027, assetId: 3 })] }, 51))]).toEqual([20_000, 20_000, 30_000]);
  });
  it("moves pre-tax money inside the account, without a sale or tax", () => {
    const point = at({ ...nothing, holdings: [pretax(80_000)] }, { ...still, tax: 20, events: [event({ type: "liquidation", year: 2027, assetId: 2 })] }, 50);
    expect([point.own.retirement, point.own.spendable, point.costs.tax, point.sales.length]).toEqual([80_000, 0, 0, 0]);
  });
});

describe("rentals", () => {
  const facts: RetirementFacts = { ...nothing, rentalCosts: 900, holdings: [house(100_000, { use: "rental", costs: 300 }), house(200_000, { id: 4, name: "Duplex", use: "rental", costs: 600 })], lasting: [{ name: "Lake rent", monthly: 1_000, assetId: 3, socialSecurity: false }, { name: "Duplex rent", monthly: 2_000, assetId: 4, socialSecurity: false }] };
  const plan = { ...still, retirementAge: 50, spending: 1_000 };
  it("stops its rent and its costs once it's sold", () => {
    expect(at(facts, plan, 50)).toMatchObject({ costs: { living: 12_000, property: 10_800 }, from: { steady: 36_000, spendable: 0 }, saved: 13_200 });
    // $200,000 from the duplex covers what the lake house's rent doesn't.
    const { costs, from } = at(facts, { ...plan, events: [event({ type: "liquidation", year: 2027, assetId: 4 })] }, 50);
    expect([costs.property, from.steady, from.spendable].map(Math.round)).toEqual([3_600, 12_000, 3_600]);
  });
  it("uses what they said one costs, and shares the rest by value", () => {
    const events = [event({ type: "liquidation", year: 2040, assetId: 4, costs: 700 })];
    expect([...rentalCosts(facts, { ...plan, events })]).toEqual([[3, 200], [4, 700]]);
    expect(at(facts, { ...plan, events }, 63).costs.property).toBe(2_400);
    // Nothing is left to run once they're all gone.
    expect(at(facts, { ...plan, events: [...events, event({ id: "f", type: "liquidation", year: 2041, assetId: 3 })] }, 65).costs.property).toBe(0);
  });
  it("leaves less to save when it paid its way, and no more when it didn't", () => {
    const saved = (rent: number) => at({ ...facts, lasting: [{ ...facts.lasting[0], monthly: rent }] }, { ...still, saving: 2_000, events: [event({ type: "liquidation", year: 2027, assetId: 3 })] }, 50).saved;
    expect([saved(1_000), saved(200)]).toEqual([24_000 - 8_400, 24_000]);
  });
  it("keeps putting away what comes out of a paycheck, and takes the lost rent from the rest", () => {
    const sold = { ...still, saving: 2_000, events: [event({ type: "liquidation", year: 2027, assetId: 3, use: "other" })] };
    const own = (paycheckSaving: number) => { const { spendable, retirement } = at({ ...facts, paycheckSaving, lasting: [{ ...facts.lasting[0], monthly: 1_000 }] }, sold, 51).own; return [retirement, spendable]; };
    // $2,000 a month, less the $700 the lake house made, leaves $1,300. The $100,000 is what it sold for.
    expect(own(1_000)).toEqual([12_000, 103_600]);
    expect(own(1_500)).toEqual([15_600, 100_000]);
  });
});

describe("living on it", () => {
  const plan = { ...still, retirementAge: 50, spending: 1_000 };
  it("runs out the first year it can't pay for", () => {
    const { points, runsOut, margin } = project({ ...nothing, cash: 30_000 }, { ...plan, throughAge: 55 });
    expect(points.map(money)).toEqual([30_000, 18_000, 6_000, 0, 0, 0]);
    expect(points[2].from).toMatchObject({ spendable: 6_000, unmet: 6_000 });
    expect(runsOut).toBe(52);
    expect(margin).toBe(30_000 - 6 * 12_000);
  });
  it("runs out while there's still a house, until they sell it", () => {
    const facts = { ...nothing, cash: 30_000, holdings: [house(300_000)] };
    expect(project(facts, { ...plan, throughAge: 55 })).toMatchObject({ runsOut: 52 });
    expect(project(facts, { ...plan, throughAge: 55, events: [event({ type: "liquidation", year: 2029, assetId: 3 })] }).runsOut).toBeNull();
  });
  it("covers the last year, and not one more", () => {
    expect(project({ ...nothing, cash: 72_000 }, { ...plan, throughAge: 55 })).toMatchObject({ runsOut: null, margin: 0 });
    expect(project({ ...nothing, cash: 71_000 }, { ...plan, throughAge: 55 }).runsOut).toBe(55);
  });
  it("spends cash, then regular investments, then pre-tax money with its tax", () => {
    const facts = { ...nothing, birthYear: 1965, cash: 12_000, holdings: [pretax(50_000), regular(12_000)] };
    const points = project(facts, { ...plan, tax: 20 }).points;
    expect(points.slice(0, 4).map(money)).toEqual([74_000, 62_000, 50_000, 35_000]);
    expect([points[1].from.spendable, points[2].from.retirement, points[2].costs.tax, points[2].costs.total]).toEqual([12_000, 15_000, 3_000, 15_000]);
  });
  it("adds 10% to pre-tax money taken out before 59½", () => {
    const facts = { ...nothing, holdings: [pretax(1_000_000)] }, taxed = { ...plan, tax: 15 };
    expect(at(facts, taxed, 59).costs.tax).toBeCloseTo((12_000 / 0.75) * 0.15);
    expect(at(facts, taxed, 59).costs.penalty).toBeCloseTo((12_000 / 0.75) * 0.1);
    expect(at(facts, taxed, 60).costs.tax).toBeCloseTo((12_000 / 0.85) * 0.15);
    expect(at(facts, taxed, 60).costs.penalty).toBe(0);
  });
  it("uses health savings for Medicare first, and for anything else last, with 20% more before 65", () => {
    const health = (value: number) => regular(value, { id: 6, name: "HSA", kind: "health" }), taxed = { ...plan, tax: 10 };
    const early = at({ ...nothing, holdings: [health(100_000)] }, taxed, 50);
    expect([early.costs.tax, early.costs.penalty].map(Math.round)).toEqual([Math.round((12_000 / 0.7) * 0.1), Math.round((12_000 / 0.7) * 0.2)]);
    const older = at({ ...nothing, birthYear: 1960, workPay: 1, cash: 100_000, holdings: [health(100_000)] }, { ...taxed, retirementAge: 67 }, 67);
    // Medicare comes out of it untaxed, and living costs out of cash.
    expect([older.costs.health, older.from.retirement, older.from.spendable, older.costs.tax]).toEqual([209.4 * 12, 209.4 * 12, 12_000, 0]);
  });
  it("adds health insurance once there's no job to cover it: a marketplace plan, then Medicare", () => {
    const facts = { ...nothing, cash: 1_000_000, workPay: 5_000 };
    expect([40, 50, 64].map((age) => Math.round(healthPremium(age)))).toEqual([703, 982, 1_650]);
    expect([54, 55, 64, 65].map((age) => Math.round(at(facts, { ...plan, retirementAge: 55 }, age).costs.health / 12))).toEqual([0, Math.round(healthPremium(55)), 1_650, 209]);
    expect(at(facts, { ...plan, people: 2 }, 65).costs.health / 12).toBeCloseTo(418.8);
    expect(at(facts, { ...plan, people: 2, healthInsurance: 800 }, 60).costs.health).toBe(9_600);
    // Somebody who's already retired has it in their budget.
    expect(at({ ...facts, workPay: 0 }, plan, 60).costs.health).toBe(0);
  });
  it("keeps spending level in today's dollars, while a loan payment stays what it is", () => {
    const facts = { ...nothing, cash: 1_000_000, debts: [debt({ balance: 120_000 })] };
    const first = at(facts, { ...plan, inflation: 5 }, 50), later = at(facts, { ...plan, inflation: 5 }, 55);
    expect(first.costs).toMatchObject({ living: 12_000, loans: 6_000 });
    expect(later.costs.living).toBeCloseTo(12_000);
    expect(later.costs.loans).toBeCloseTo(6_000 / 1.05 ** 5);
    expect(at(facts, { ...plan, inflation: 5 }, 71).costs.loans).toBe(0);
  });
  it("keeps paying property taxes and insurance after the mortgage is gone, and rising with prices", () => {
    const facts = { ...nothing, cash: 1_000_000, holdings: [house(300_000)], debts: [debt({ balance: 24_000, months: 24, payment: 1_300, escrow: 300, assetId: 3 })] };
    const costs = (age: number) => at(facts, { ...plan, inflation: 5 }, age).costs;
    expect([costs(50).loans, costs(50).property]).toEqual([12_000, 3_600]);
    expect(costs(52).loans).toBe(0);
    expect(costs(60).property).toBeCloseTo(3_600);
  });
  it("saves income above spending", () => expect(money(at(nothing, { ...plan, otherIncome: 20_000 }, 51))).toBe(8_000));
  it("reads a change from classic as everything they'd spend in a year, with loans already in it", () => {
    const facts = { ...nothing, cash: 1_000_000, debts: [debt({ balance: 60_000 })] };
    const change = { ...plan, events: [event({ type: "expense_change", year: 2032, amount: 30_000 })] };
    expect([54, 55, 61].map((age) => at(facts, change, age).costs.total)).toEqual([18_000, 30_000, 24_000]);
  });
  it("reads a change made here as living costs a month, and gives classic the whole year's spending", () => {
    const facts = { ...nothing, budget: 2_000, cash: 1_000_000, debts: [debt({ balance: 60_000 })] }, prices = { ...plan, inflation: 2 };
    const made = spendingChange(facts, prices, 1_500, 2032);
    expect(made.amount).toBeCloseTo(1_500 * 12 * 1.02 ** 5 + 6_000);
    const change = { ...prices, events: [event({ type: "expense_change", year: 2032, ...made })] };
    expect(at(facts, change, 56).costs.living).toBeCloseTo(18_000);
    // Then somebody changes it in classic.
    const edited = { ...change.events[0], amount: 60_000 };
    expect(at(facts, { ...change, events: [edited] }, 55).costs.living).toBeCloseTo((60_000 - 6_000) / 1.02 ** 5);
    // Either way, the dialog shows what it leaves a month.
    expect(livingAfter(facts, prices, change.events[0])).toBe(1_500);
    expect(livingAfter(facts, prices, edited)).toBeCloseTo((60_000 - 6_000) / 1.02 ** 5 / 12);
  });
  it("uses a change saved before retirement only until spending is set here", () => {
    const plans = { ...still, retirementAge: 60, events: [event({ type: "expense_change", year: 2030, amount: 54_000 })] };
    const facts = { ...nothing, budget: 5_000, cash: 1_000_000 };
    expect(at(facts, plans, 60).costs.living).toBe(54_000);
    expect(at(facts, { ...plans, spending: 3_000 }, 60).costs.living).toBe(36_000);
  });
  it("adds health insurance on top of a change from classic, which never had any", () => {
    const facts = { ...nothing, budget: 2_000, cash: 1_000_000, workPay: 3_000 };
    const { costs } = at(facts, { ...still, retirementAge: 52, healthInsurance: 400, events: [event({ type: "expense_change", year: 2032, amount: 30_000 })] }, 55);
    expect([costs.living, costs.health]).toEqual([30_000, 4_800]);
  });
  it("holds back a change from classic that leaves far too little to live on, until they say it's right", () => {
    // $60,000 was the whole of one budget. Next to another one's $48,000 of loans and property, it leaves $1,000 a month instead of $5,000.
    const facts = { ...nothing, budget: 9_000, rentalCosts: 2_000, rentalPlan: 2_000, cash: 3_000_000, holdings: [house(300_000, { use: "rental", costs: 2_000 })], debts: [debt({ balance: 900_000, payment: 2_000 })] };
    const change = event({ type: "expense_change", year: 2032, amount: 60_000 }), plans = { ...still, retirementAge: 50, events: [change] };
    expect(at(facts, plans, 55)).toMatchObject({ costs: { living: 60_000 }, held: { event: change, living: 12_000 } });
    expect(at(facts, { ...plans, settled: [confirmed(change)] }, 55)).toMatchObject({ costs: { living: 12_000 } });
    expect(at(facts, { ...plans, settled: [confirmed(change)] }, 55).held).toBeUndefined();
    // Typed here, it's living costs and nothing else, so there's nothing to ask.
    expect(at(facts, { ...plans, events: [{ ...change, today: 1_000, todayOf: 60_000 }] }, 55).costs.living).toBe(12_000);
    // A drop that people really do make counts right away.
    expect(at(facts, { ...plans, events: [{ ...change, amount: 96_000 }] }, 55).costs.living).toBe(48_000);
  });
});

describe("loans", () => {
  it("ends when it's paid off", () => {
    expect(payoff(debt(), 2027, 4)).toEqual({ owed: [12_000, 6_000, 0, 0], paid: [6_000, 6_000, 0, 0], clear: 2029 });
  });
  it("goes by the payoff date when there is one, without the taxes and insurance in the payment", () => {
    const { paid, clear } = payoff(debt({ balance: 100_000, rate: 5, payment: 3_000, months: 60, escrow: 1_112.88 }), 2027, 8)!;
    expect(paid.slice(0, 6).map(Math.round)).toEqual([22_645, 22_645, 22_645, 22_645, 22_645, 0]);
    expect(clear).toBe(2032);
  });
  it("works out a payment from the date, and gives up without either", () => {
    expect(payoff(debt({ balance: 60_000, payment: null, months: 60 }), 2027, 1)!.paid[0]).toBeCloseTo(12_000);
    expect(payoff(debt({ payment: null }), 2027, 5)).toBeNull();
  });
  it("never ends when the payment doesn't cover the interest", () => expect(payoff(debt({ balance: 100_000, rate: 12, payment: 900 }), 2027, 40)!.clear).toBeNull());
});

const stream = (more: Partial<IncomeStream> = {}) => ({ id: 1, name: "Acme", annual_income: 96_000, tax_rate: 0.2, pay_frequency: "monthly", include_extra_paychecks: false, include_in_budget: true, pre_tax_deduction_items: [], ...more }) as unknown as IncomeStream;
const asset = (more: Partial<NonCashAsset> = {}) => ({ id: 1, budgetId: 1, name: "Brokerage", asset_type: "investment", current_value: 1_000, estimated_return_percentage: 5, is_rmd_qualified: false, is_liquid: true, ...more }) as NonCashAsset;
const envelope = (monthly_amount: number) => ({ monthly_amount, is_system: false, is_buffer: false });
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
    // Paid every two weeks, all 26 paychecks save, though a budget that leaves out the extra two plans on 24.
    const biweekly = stream({ annual_income: 104_000, pay_frequency: "bi-weekly", pre_tax_deduction_items: [{ id: "a", name: "401k", type: "percentage", value: 10 }] as IncomeStream["pre_tax_deduction_items"] });
    expect(retirementFacts([budget({ incomeStreams: [biweekly] })], 1977, 2027).paycheckSaving).toBeCloseTo(10_400 / 12);
    // Classic's share of what's left over still counts.
    expect(budgetSaving({ ...facts, takeHome: 5_000, budget: 4_000 }, 20)).toBe(1_250);
  });
  it("knows which accounts are pre-tax, and which things are only worth something once they're sold", () => {
    const kinds = retirementFacts([budget({ assets: [
      asset({ id: 1 }), asset({ id: 2, name: "Acme 401(k)" }), asset({ id: 3, name: "Roth IRA" }), asset({ id: 4, name: "Roth 401k" }), asset({ id: 5, name: "Rollover IRA", estimated_return_percentage: 0 }),
      asset({ id: 6, name: "Old plan", is_rmd_qualified: true }), asset({ id: 7, name: "House", asset_type: "real_estate", is_liquid: false, estimated_return_percentage: 0 }),
    ] })], 1977, 2027).holdings.map(({ kind, byName, growth }) => [kind, byName, growth]);
    expect(kinds).toEqual([["regular", false, 5], ["pretax", true, 5], ["regular", false, 5], ["regular", false, 5], ["pretax", true, null], ["pretax", false, 5], ["thing", false, 0]]);
  });
  it("never takes a house or a car for cash, sets the kids' money and locked accounts aside, and knows a health savings account", () => {
    const read = retirementFacts([budget({ assets: [
      asset({ id: 1, name: "House", asset_type: "real_estate" }), asset({ id: 2, name: "Truck", asset_type: "vehicle" }), asset({ id: 3, name: "Kids Savings" }), asset({ id: 4, name: "Private fund", is_liquid: false }),
      asset({ id: 5, name: "Lively HSA" }), asset({ id: 6, name: "Roth IRA" }), asset({ id: 7, name: "Savings bond", asset_type: "other" }), asset({ id: 8, name: "Boat share", asset_type: "other", is_liquid: false }), asset({ id: 9, name: "Old 401(k)", is_liquid: false }),
    ] })], 1977, 2027).holdings.map(({ kind, aside, taxFree }) => [kind, aside, taxFree]);
    expect(read).toEqual([["thing", null, false], ["thing", null, false], ["regular", "others", false], ["regular", "locked", false], ["health", null, false], ["regular", null, true], ["regular", null, false], ["thing", null, false], ["pretax", null, false]]);
  });
  it("finds the taxes and insurance inside a mortgage payment, but not in other loans or a few dollars of rounding", () => {
    const loan = (more: object) => ({ balance: 120_000, interest_rate: 0, minimum_payment: 1_300, maturity_date: "2036-12-15", include_in_net_worth: true, ...more }) as Loan;
    const { debts } = retirementFacts([budget({ assets: [asset({ id: 7, name: "House", asset_type: "real_estate" })], loans: [loan({ id: 1, name: "Home", linked_non_cash_asset_id: 7 }), loan({ id: 2, name: "Mortgage" }), loan({ id: 3, name: "Car" }), loan({ id: 4, name: "Mortgage 2", minimum_payment: 1_020 }), loan({ id: 5, name: "Mortgage 3", maturity_date: null })] })], 1977, 2027, 1);
    expect(debts.map(({ months, escrow }) => [months, escrow])).toEqual([[120, 300], [120, 300], [120, 0], [120, 0], [null, 0]]);
  });
  it("keeps a rental budget's costs out of living costs, and shares them by value", () => {
    const rentals = budget({
      id: 2, name: "Rentals", categories: [envelope(1_900)], assets: [asset({ id: 7, name: "Lake house", asset_type: "real_estate", current_value: 100_000 }), asset({ id: 8, name: "Duplex", asset_type: "real_estate", current_value: 300_000 })],
      loans: [{ id: 1, name: "Duplex loan", balance: 50_000, minimum_payment: 700, include_in_net_worth: true, linked_non_cash_asset_id: 8, starting_balance: 210_000 }] as Loan[], incomeStreams: [stream({ id: 5, name: "Rent", linked_non_cash_asset_id: 8 }), stream({ id: 6, name: "Empty", annual_income: 0, linked_non_cash_asset_id: 7 })],
    });
    const home = budget({ categories: [envelope(4_000)], assets: [asset({ id: 9, name: "Cabin", asset_type: "real_estate", current_value: 90_000 }), asset({ id: 10, name: "House", asset_type: "real_estate", current_value: 400_000 })], incomeStreams: [stream()] });
    const facts = retirementFacts([home, rentals], 1977, 2027);
    expect([facts.rentalCosts, budgetSpending(facts)]).toEqual([1_200, 4_000]);
    expect(facts.holdings.map(({ name, use, costs, borrowed }) => [name, use, costs, borrowed])).toEqual([["Cabin", "other", 0, 0], ["House", "home", 0, 0], ["Lake house", "rental", 300, 0], ["Duplex", "rental", 900, 210_000]]);
    // With a job in it, it isn't only for rentals, and its costs are living costs.
    expect(retirementFacts([{ ...rentals, incomeStreams: [...rentals.incomeStreams, stream()] }], 1977, 2027).rentalCosts).toBe(0);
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
  it("finds the same first shortfall as the full timeline when trying different ages", () => {
    const facts = {
      ...nothing, cash: 10_000, workPay: 4_500, workGross: 70_000, budget: 3_000,
      holdings: [regular(20_000), pretax(100_000), house(200_000)],
      debts: [debt({ assetId: 3, payment: 600, balance: 80_000 })],
    };
    const events = [
      event({ type: "liquidation", assetId: 3, year: 2041 }),
      event({ id: "change", type: "expense_change", amount: 48_000, year: 2047 }),
    ];
    for (const retirementAge of [45, 50, 55, 67, 80]) {
      const plan = { ...STARTING_PLAN, retirementAge, events, spending: 2_800, saving: 500 };
      for (const shift of [-2, 0, 2]) {
        expect(runsOutAt(facts, plan, shift)).toBe(project(facts, plan, shift).runsOut);
      }
    }
  });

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
  it("sells property only when the money would run out, and the home last", () => {
    const places = { ...nothing, birthYear: 1962, cash: 24_000, holdings: [house(500_000, { use: "home" }), house(36_000, { id: 4, name: "Cabin" }), house(60_000, { id: 5, name: "Duplex" })] };
    const through = (throughAge: number) => salesToLast(places, { ...still, retirementAge: 65, throughAge, spending: 1_000 });
    expect(through(66)).toBeNull();
    expect(through(69)).toMatchObject({ sales: [{ name: "Duplex", age: 67, home: false }], runsOut: null });
    expect(through(80)!.sales.map(({ name, age, home }) => [name, age, home])).toEqual([["Duplex", 67, false], ["Cabin", 72, false], ["Lake house", 75, true]]);
    expect(through(120)).toMatchObject({ runsOut: 116 });
    // Nothing to sell, or nothing that helps.
    expect(salesToLast({ ...places, holdings: [] }, { ...still, retirementAge: 65, throughAge: 80, spending: 1_000 })).toBeNull();
    expect(waysToClose(places, { ...still, retirementAge: 65, throughAge: 69, spending: 1_000 }).sell).toMatchObject({ runsOut: null });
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
    // Something they could do is only worth listing when it helps.
    for (const { theirs, effect } of found) if (theirs) expect(effect.kind === "left" ? effect.amount : effect.years).toBeGreaterThan(0);
    for (const id of ["benefit-cut", "prices"]) {
      const { theirs, effect } = found.find((lever) => lever.id === id)!;
      expect([theirs, effect.kind === "left" ? effect.amount < 0 : effect.years < 0]).toEqual([false, true]);
    }
  });
  it("suggests selling a rental before the home, however much more the home is worth", () => {
    const both = { ...facts, holdings: [...facts.holdings.slice(0, 1), house(900_000, { use: "home" }), house(200_000, { id: 4, name: "Duplex", use: "rental" })] };
    expect(levers(both, plan, outlook(both, plan)).find(({ id }) => id === "sell")).toMatchObject({ name: "Duplex" });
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
    const from = (level: RetirementPlan["socialSecurity"], year: number) => project(collecting, { ...retired, socialSecurity: level }).points.find((point) => point.year === year)!.from;
    expect([from("full", 2040).socialSecurity, from("full", 2040).steady]).toEqual([24_000, 12_000]);
    expect([from("reduced", 2032).socialSecurity, from("reduced", 2033).socialSecurity, from("reduced", 2033).steady].map(Math.round)).toEqual([24_000, 18_720, 12_000]);
    // "None" is how somebody in classic keeps it from being counted twice.
    expect(from("none", 2040).socialSecurity).toBe(24_000);
    expect(levers(collecting, { ...retired, socialSecurity: "full" }, outlook(collecting, { ...retired, socialSecurity: "full" })).find(({ id }) => id === "benefit-cut")?.effect.kind).toBeDefined();
  });
  it("adds up in every year: where the money comes from is what it costs, and the rest is saved", () => {
    const everything: RetirementFacts = {
      ...facts, cards: 2_000, rentalCosts: 500, holdings: [...facts.holdings, regular(40_000, { growth: 9 }), house(250_000, { id: 4, name: "Duplex", use: "rental", costs: 500, growth: 3 }), regular(15_000, { id: 6, name: "HSA", kind: "health", growth: 5 })],
      debts: [...facts.debts, debt({ id: 10, name: "Duplex loan", balance: 90_000, rate: 5, months: 200, payment: 900, escrow: 236, assetId: 4 })], lasting: [{ name: "Rent", monthly: 1_600, assetId: 4, socialSecurity: false }],
    };
    const events = [event({ id: "a", type: "liquidation", year: 2040, assetId: 4 }), event({ id: "b", type: "one_time_expense", year: 2034, amount: 40_000 }), event({ id: "c", type: "one_time_expense", year: 2050, amount: 40_000 }), event({ id: "d", type: "expense_change", year: 2055, amount: 90_000 })];
    for (const retirementAge of [52, 58, 66, 72]) for (const { costs, from, saved, retired, age } of project(everything, { ...plan, retirementAge, events }).points) {
      const { total, ...parts } = costs;
      expect(Object.values(parts).reduce((sum, amount) => sum + amount, 0)).toBeCloseTo(total);
      expect(Math.min(...Object.values(costs), ...Object.values(from)), `${retirementAge} at ${age}`).toBeGreaterThanOrEqual(0);
      expect(Object.values(from).reduce((sum, amount) => sum + amount, 0) - (retired ? saved : 0), `${retirementAge} at ${age}`).toBeCloseTo(total, 0);
    }
  });
});

describe("side by side", () => {
  const facts: RetirementFacts = {
    ...nothing, cash: 20_000, holdings: [pretax(350_000, { growth: null }), house(300_000)], debts: [debt({ balance: 120_000, payment: 700, months: 240, escrow: 200, assetId: 3 })], workPay: 6_000, workGross: 96_000, takeHome: 7_000, budget: 5_400, goalFunding: 400, paycheckSaving: 800,
    lasting: [{ name: "Annuity", monthly: 1_000, assetId: null, socialSecurity: false }],
  };
  const plan: RetirementPlan = { ...STARTING_PLAN, events: [event({ type: "liquidation", year: 2044, assetId: 3 })] };
  it("starts from today's budget, then the age they picked and the earliest that lasts, in order", () => {
    const now = outlook(facts, plan), [today, earliest, picked] = standpoints(facts, plan, now);
    // $5,000 without goals, of which $700 is the loan: $500 to it and $200 for taxes and insurance.
    expect(today).toMatchObject({ id: "today", age: 50, own: { spendable: 20_000, retirement: 350_000, property: 180_000, netWorth: 550_000 }, month: { costs: { living: 4_300, property: 200, loans: 500, health: 0, total: 5_000 }, from: { pay: 6_000, steady: 1_000, unmet: 0 }, extra: 2_000 } });
    expect(today.runsOut).toBeUndefined();
    expect([earliest.id, earliest.age, earliest.runsOut]).toEqual(["earliest", now.earliest!.expected, null]);
    expect(earliest.own).toEqual(at(facts, { ...plan, retirementAge: earliest.age }, earliest.age).own);
    expect([picked.id, picked.age, picked.sold]).toEqual(["picked", 67, ["Lake house"]]);
    const sooner = { ...plan, retirementAge: now.earliest!.expected! - 2 };
    expect(standpoints(facts, sooner, outlook(facts, sooner)).map(({ id }) => id)).toEqual(["today", "picked", "earliest"]);
  });
  it("says when today's budget plans more than comes in, and who covers it", () => {
    const now = (more: Partial<RetirementFacts>) => { const whose = { ...facts, ...more }; return standpoints(whose, plan, outlook(whose, plan))[0].month; };
    expect(now({ budget: 8_400 })).toMatchObject({ costs: { total: 8_000 }, from: { pay: 6_000, steady: 1_000, spendable: 0, unmet: 1_000 }, extra: 0 });
    expect(now({ workPay: 0, takeHome: 1_000 })).toMatchObject({ costs: { total: 5_000 }, from: { pay: 0, steady: 1_000, spendable: 4_000, unmet: 0 }, extra: 0 });
  });
  it("leaves out the earliest when it's the one they picked, and when nothing lasts", () => {
    const ids = (plan: RetirementPlan, whose = facts) => standpoints(whose, plan, outlook(whose, plan)).map(({ id }) => id);
    expect(ids({ ...plan, retirementAge: outlook(facts, plan).earliest!.expected! })).toEqual(["today", "picked"]);
    expect(ids({ ...plan, spending: 30_000 })).toEqual(["today", "picked"]);
    expect(ids({ ...plan, retirementAge: 50 }).slice(0, 2)).toEqual(["today", "picked"]);
  });
  it("has one column for somebody who has already stopped", () => {
    const whose = { ...facts, workPay: 0, takeHome: 1_000 }, stopped = { ...plan, retirementAge: 50 }, [only, ...more] = standpoints(whose, stopped, outlook(whose, stopped));
    expect([only.id, only.age, more.length]).toEqual(["picked", 50, 0]);
    expect(Object.values(only.month.from).reduce((sum, amount) => sum + amount, 0)).toBeCloseTo(only.month.costs.total);
  });
  it("shows a month without that year's one-time costs, and it still adds up", () => {
    const wedding = { ...plan, retirementAge: 60, events: [event({ type: "one_time_expense", year: 2040, amount: 30_000 })] };
    for (const point of project(facts, wedding).points) {
      const { costs, from, extra } = typicalMonth(point);
      expect(costs.total * 12).toBeCloseTo(point.costs.total - point.costs.oneTime);
      expect(Object.values(from).reduce((sum, amount) => sum + amount, 0)).toBeCloseTo(costs.total + extra);
      expect(Math.min(...Object.values(from))).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("what happens when", () => {
  const facts: RetirementFacts = { ...nothing, cash: 60_000, workPay: 5_000, workGross: 60_000, holdings: [pretax(900_000), house(200_000)], debts: [debt({ balance: 60_000 })] };
  const plan: RetirementPlan = { ...still, socialSecurity: "full", retirementAge: 55, throughAge: 90, spending: 2_000 };
  const when = (plan: RetirementPlan, whose = facts) => milestones(whose, plan, project(whose, plan)).map(({ id, age }) => [id, age]);
  it("puts what they planned and what follows from it in order", () => {
    expect(when({ ...plan, events: [event({ id: "s", type: "liquidation", year: 2045, assetId: 3 }), event({ id: "old", year: 2020, amount: 5 })] })).toEqual([["retire", 55], ["spent", 56], ["loan", 60], ["penalty-ends", 60], ["medicare", 65], ["benefit", 67], ["event", 68], ["end", 90]]);
  });
  it("gives a sale what it comes to, and says when the money runs out", () => {
    const found = milestones({ ...facts, holdings: [house(200_000)] }, { ...plan, events: [event({ type: "liquidation", year: 2045, assetId: 3 })] }, project({ ...facts, holdings: [house(200_000)] }, { ...plan, events: [event({ type: "liquidation", year: 2045, assetId: 3 })] }));
    expect(found.find(({ id }) => id === "event")).toMatchObject({ sale: { price: 200_000, kept: 200_000 } });
    expect(found.find(({ id }) => id === "runs-out")).toMatchObject({ age: 56 });
  });
  it("leaves out a loan that's paid off by a sale", () => {
    const owed = { ...facts, debts: [debt({ balance: 60_000, assetId: 3 })] };
    expect(when({ ...plan, events: [event({ type: "liquidation", year: 2030, assetId: 3 })] }, owed).map(([id]) => id)).not.toContain("loan");
  });
});

describe("what to check", () => {
  const found = (facts: RetirementFacts, plan = STARTING_PLAN, spending: { monthly: number; months: number } | null = null) => checks(facts, plan, spending, outlook(facts, plan));
  const ids = (...given: Parameters<typeof found>) => found(...given).map(({ id }) => id);
  it("points out what's missing", () => {
    expect(ids(nothing)).toEqual(["no-savings", "no-pay"]);
    expect(ids({ ...nothing, workPay: 10, workGross: 1, holdings: [pretax(1, { growth: null, byName: true })], debts: [debt({ payment: null })], takeHome: 10, budget: 20 }, { ...STARTING_PLAN, retirementAge: 60 })).toEqual(["no-payment", "over-budget", "no-growth", "by-name", "insurance"]);
  });
  it("compares the plan with what was really spent, until somebody decides, and says what it would change", () => {
    const facts = { ...nothing, workGross: 1, workPay: 9_000, holdings: [pretax(900_000, { growth: 6 })], takeHome: 9_000, budget: 5_000, goalFunding: 500 }, settled = { ...STARTING_PLAN, healthInsurance: 0 };
    const [check] = found(facts, settled, { monthly: 5_400, months: 6 });
    expect(check).toMatchObject({ id: "spending", planned: 4_500, actual: 5_400, spending: 5_400 });
    const { moves } = check as Extract<typeof check, { id: "spending" }>;
    expect(moves!.from).toBe(outlook(facts, settled).earliest!.expected);
    expect(moves!.to).toBe(earliestAge(facts, { ...settled, spending: 5_400 }));
    expect(moves!.to! > moves!.from!).toBe(true);
    expect(ids(facts, settled, { monthly: 4_700, months: 6 })).toEqual([]);
    expect(ids(facts, { ...settled, spending: 4_000 }, { monthly: 5_400, months: 6 })).toEqual([]);
  });
  it("asks about a change from classic that leaves far less to live on, and says what it would decide", () => {
    const facts = { ...nothing, workGross: 1, workPay: 9_000, cash: 300_000, budget: 5_000, takeHome: 9_000, holdings: [pretax(400_000)], debts: [debt({ balance: 300_000, payment: 1_000 })] };
    const plan = { ...STARTING_PLAN, healthInsurance: 0, inflation: 2, saving: 2_000, events: [event({ type: "expense_change", year: 2037, amount: 30_000 })] };
    const [check] = found(facts, plan);
    expect(check).toMatchObject({ id: "spending-drop", event: { id: "e" }, settles: "spending-drop:e:30000" });
    const { before, after, total, others, counting } = check as Extract<typeof check, { id: "spending-drop" }>;
    expect([before, total, others].map(Math.round)).toEqual([4_000, Math.round(30_000 / 1.02 ** 10), Math.round(12_000 / 1.02 ** 10)]);
    expect(after).toBeCloseTo((total - others) / 12);
    const settled = { ...plan, settled: ["spending-drop:e:30000"] };
    expect(counting).toEqual(outlook(facts, settled).earliest);
    expect(counting!.expected! < outlook(facts, plan).earliest!.expected!).toBe(true);
    // They've said it's right, or picked it here in today's money, or it isn't much of a drop. A new amount asks again.
    expect(ids(facts, settled)).not.toContain("spending-drop");
    expect(ids(facts, { ...plan, events: [{ ...plan.events[0], today: 1_000, todayOf: 30_000 }] })).not.toContain("spending-drop");
    expect(ids(facts, { ...plan, events: [{ ...plan.events[0], amount: 68_000 }] })).not.toContain("spending-drop");
    expect(ids(facts, { ...settled, events: [{ ...plan.events[0], amount: 29_000 }] })).toContain("spending-drop");
  });
  it("compares living costs with what was really spent on them, without budgets that are only for rentals", () => {
    const facts = { ...nothing, workGross: 1, workPay: 9_000, holdings: [pretax(900_000, { growth: 6 })], takeHome: 9_000, budget: 8_000, rentalCosts: 2_000, rentalPlan: 3_000, debts: [debt({ balance: 90_000, payment: 1_000 })] };
    expect(found(facts, { ...STARTING_PLAN, healthInsurance: 0 }, { monthly: 6_200, months: 12 })[0]).toMatchObject({ id: "spending", planned: 5_000, actual: 6_200, spending: 6_200 });
  });
  it("asks about guesses in a sale, selling a home, and what was left out or held back", () => {
    const facts = { ...nothing, workGross: 1, holdings: [pretax(50_000, { growth: 10 }), house(300_000, { use: "home" }), regular(9_000, { aside: "others", name: "Kids" })] };
    const plan = { ...STARTING_PLAN, events: [event({ type: "liquidation", year: 2040, assetId: 3 })] };
    expect(found(facts, plan)).toMatchObject([{ id: "paid", items: [{ name: "Lake house", paid: 150_000 }] }, { id: "home-sale", name: "Lake house" }, { id: "left-out", items: [{ name: "Kids", value: 9_000, why: "others" }] }, { id: "growth", items: [{ name: "401(k)", growth: 10 }], limit: 7 }]);
    expect(ids(facts, { ...plan, events: [{ ...plan.events[0], paid: 100_000, use: "other" }], included: [1], growthLimit: 15 })).toEqual([]);
    expect(ids(facts, { ...plan, settled: ["paid:3", "home-sale:3", "left-out:1", "growth:7"] })).toEqual([]);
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
    const changed: RetirementPlan = { ...STARTING_PLAN, retirementAge: 61, spending: 4_100, saving: 0, socialSecurity: "reduced", socialSecurityAmount: 30_000, excluded: [4], included: [5], savePaidOffLoans: true, growthLimit: 9, sellingCosts: 6, gainsTax: 20, people: 2, healthInsurance: 0, settled: ["growth:7"], events: [event({ amount: 5, today: 4, todayOf: 5 }), event({ id: "s", type: "liquidation", assetId: 3, paid: 1, bought: 2001, costs: 0, use: "rental" })] };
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
    for (const bad of [null, [], {}, { retirement_age: 12 }, { retirement_age: 60.5 }, { retirement_age: "60" }, { rmd_age: 73 }, { anything: 1 }, { inflation_rate: 90 }, { social_security_benefit_level: "most" }, { excluded_asset_ids: ["1"] }, { timeline_events: [{ id: "a", type: "windfall", year: 2030 }] }, { timeline_events: [{ id: "a", type: "liquidation", year: 2030 }] }, { save_paid_off_loans: 1 }, { retirement_people: 3 }, { investment_growth_limit: 20 },
      { timeline_events: [{ id: "a", type: "liquidation", year: 2030, assetId: 1, paid: -1 }] }, { timeline_events: [{ id: "a", type: "liquidation", year: 2030, assetId: 1, bought: 2031 }] }, { timeline_events: [{ id: "a", type: "liquidation", year: 2030, assetId: 1, use: "boat" }] }, { retirement_checks_settled: [1] }])
      expect(settingsProblem(bad), JSON.stringify(bad)).toEqual(expect.any(String));
    expect(settingsProblem({ retirement_monthly_spending: null, retirement_monthly_saving: 0 })).toBeNull();
  });
});
