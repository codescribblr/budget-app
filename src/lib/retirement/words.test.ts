import { describe, expect, it } from "vitest";
import type { RetirementFacts } from "./facts";
import { milestones, outlook, type Lever, type Outlook } from "./insights";
import { STARTING_PLAN, type RetirementPlan } from "./plan";
import { project } from "./project";
import { ageRange, changeWords, effectWords, eventWords, leverTitle, milestoneWords, movesWords, ownedWords, roughly, saleWords, standingDetail } from "./words";

const facts: RetirementFacts = {
  year: 2027, birthYear: 1957, cash: 240_000, cards: 0, holdings: [{ id: 3, budgetId: 1, name: "Lake house", value: 250_400, growth: 0, kind: "thing", byName: false, taxFree: false, aside: null, use: "other", costs: 0, borrowed: 0 }], debts: [], lasting: [{ name: "Pension", monthly: 500, assetId: null, socialSecurity: false }],
  workPay: 0, workGross: 0, takeHome: 500, budget: 1_500, goalFunding: 0, rentalCosts: 0, rentalPlan: 0, paycheckSaving: 0, goalSaving: 0,
};
const still: RetirementPlan = { ...STARTING_PLAN, retirementAge: 65, throughAge: 80, growth: 0, cashGrowth: 0, inflation: 0, tax: 0, socialSecurity: "none" };
const range = (expected: number | null, cautious: number | null, now = 45) => ageRange({ earliest: { expected, cautious } }, now);

describe("the answer in words", () => {
  it("gives a range, one age, or says there isn't one", () => {
    expect(range(63, 67)?.title).toBe("Around 63 to 67");
    expect(range(63, 63)?.title).toBe("Around 63");
    expect(range(63, null)?.title).toBe("63 at the earliest");
    expect(range(null, null)?.title).toBe("Not by 80, as things stand");
    expect(range(45, 45)?.title).toBe("You could stop now");
    expect(range(45, 52)?.title).toBe("Between now and 52");
    expect(range(45, 52)?.detail).toMatch(/last from now if .* and from 52 even if/);
    expect(ageRange({ earliest: null }, 70)).toBeNull();
  });
  it("names the age the money runs out", () => {
    const now = outlook(facts, { ...still, throughAge: 95 });
    expect(now.expected.runsOut).toBe(90);
    expect(standingDetail(now, still)).toBe("Your money would run out when you’re about 90, and you’re planning through 95.");
    expect(standingDetail(outlook(facts, still), still)).toMatch(/^Your money lasts through 80, even if/);
  });
  it("keeps property apart from money they could spend", () => {
    const own = { spendable: 515_200, retirement: 417_000, property: 938_600, leftOut: 0, debts: 0, netWorth: 1_870_800 };
    expect(ownedWords(own)).toBe("You’d start with $515,000 you can spend and $417,000 in retirement accounts. Another $939,000 would be in property, which only becomes cash when you sell it.");
    expect(ownedWords({ ...own, spendable: 0, retirement: 0, property: 0 })).toBe("You’d start with nothing in cash or investments.");
  });
  it("says where a change would move the earliest age", () => {
    expect([movesWords({ from: 47, to: 55 }), movesWords({ from: 47, to: null }), movesWords({ from: null, to: 71 }), movesWords(null)]).toEqual(["from 47 to 55", "from 47 to past 80", "from past 80 to 71", null]);
  });
  it("rounds big sums so they don't look exact", () => {
    expect([roughly(1_561_482), roughly(8_449), roughly(-20_499)]).toEqual(["$1,561,000", "$8,400", "-$20,000"]);
    expect(roughly(-3)).not.toContain("-");
  });
});

describe("changes in words", () => {
  const lever = (more: Partial<Lever>): Lever => ({ id: "save", amount: 250, change: {}, theirs: true, effect: { kind: "retire", years: 1 }, ...more });
  it("says what each one does for the person", () => {
    expect(leverTitle(lever({})).title).toBe("Save $250 more a month");
    expect(leverTitle(lever({ id: "loan", amount: 385, name: "Car loan" })).title).toBe("Save your Car loan payment once it’s paid off");
    expect(leverTitle(lever({ id: "loan", amount: 800 })).title).toBe("Save your loan payments once they’re paid off");
    const selling = (use: Lever["use"]) => leverTitle(lever({ id: "sell", amount: 176_400, name: "Duplex", use })).detail;
    expect(selling("rental")).toBe("You’d keep about $176,000 after selling costs, tax and any loan. Its rent would stop.");
    expect([selling("home"), selling("other")].map((text) => text?.split("loan. ")[1])).toEqual(["This doesn’t count what living somewhere else would cost.", "If it’s your home, this doesn’t count what living somewhere else would cost."]);
    const says = (effect: Lever["effect"]) => effectWords(lever({ effect }), STARTING_PLAN);
    expect(says({ kind: "retire", years: 1 })).toEqual({ text: "Retire 1 year sooner", good: true });
    expect(says({ kind: "retire", years: -2 })).toEqual({ text: "Retire 2 years later", good: false });
    expect(says({ kind: "lasts", years: 4, always: false }).text).toBe("Lasts 4 years longer");
    expect(says({ kind: "lasts", years: 4, always: true }).text).toBe("Lasts through 95");
    expect(says({ kind: "lasts", years: -3, always: true }).text).toBe("Runs out 3 years short");
    expect(says({ kind: "left", amount: -82_000 })).toEqual({ text: "$82,000 less at the end", good: false });
  });
  it("lists what's being tried", () => {
    expect(changeWords(STARTING_PLAN, { ...STARTING_PLAN, retirementAge: 63, spending: 3_200, tax: 15, inflation: 4 })).toEqual(["retire at 63", "spend $3,200 a month", "your assumptions"]);
    expect(changeWords({ ...STARTING_PLAN, saving: 500 }, STARTING_PLAN)).toEqual(["save from your budget"]);
    expect(changeWords(STARTING_PLAN, STARTING_PLAN)).toEqual([]);
  });
  it("names an event by its own name, by what's sold, or by what it is", () => {
    const words = (event: Parameters<typeof eventWords>[0], plan = still) => eventWords(event, facts, plan);
    expect(words({ id: "a", type: "liquidation", year: 2030, assetId: 3 })).toEqual({ title: "Sell Lake house", amount: null, past: false });
    expect(words({ id: "a", type: "liquidation", year: 2030, assetId: 99 }).amount).toBe("Doesn’t count");
    expect(words({ id: "a", type: "windfall", year: 2020, amount: 5_000, description: "Inheritance" })).toEqual({ title: "Inheritance", amount: "+$5,000", past: true });
    // Classic's amount is in that year's dollars, and everything here is in today's.
    expect(words({ id: "a", type: "one_time_expense", year: 2028, amount: 20_600 }, { ...still, inflation: 3 })).toMatchObject({ title: "A big expense", amount: "−$20,000" });
  });
});

describe("a sale in words", () => {
  const sale = { assetId: 3, name: "Lake house", price: 300_000, fees: 24_000, loan: 66_000, tax: 21_400, kept: 188_600 };
  it("shows where the price goes", () => {
    expect(saleWords(sale)).toBe("Sells for about $300,000. You’d keep $189,000 after $24,000 in selling costs, $66,000 for the loan, and $21,000 in tax.");
    expect(saleWords({ ...sale, fees: 0, loan: 0, tax: 0, kept: 300_000 })).toBe("Sells for about $300,000.");
  });
  it("says when it wouldn't cover the loan", () => {
    expect(saleWords({ ...sale, loan: 290_000, tax: 0, kept: -14_000 })).toBe("Sells for about $300,000. You’d owe $14,000 on top of that, after $24,000 in selling costs and $290,000 for the loan.");
  });
});

describe("what happens when, in words", () => {
  const says = (plan: RetirementPlan, of = facts) => { const projection = project(of, plan); return milestones(of, plan, projection).map((one) => { const { title, detail, amount } = milestoneWords(one, of, plan, projection); return [one.age, title, detail, amount]; }); };
  it("covers a sale, a change in living costs and the end", () => {
    const plan = (amount: number) => ({ ...still, sellingCosts: 10, gainsTax: 0, events: [{ id: "a", type: "liquidation" as const, year: 2030, assetId: 3 }, { id: "b", type: "expense_change" as const, year: 2032, amount }] });
    // $240,000 and $225,360 from the sale, less five years at $12,000 and five at $8,400.
    expect(says(plan(14_400))).toEqual([
      [73, "Sell Lake house", "Sells for about $250,000. You’d keep $225,000 after $25,000 in selling costs.", "+$225,000"],
      [75, "A change in living costs", "Living costs go from $1,500 to $1,200 a month.", "$1,200 a month"],
      [80, "You’re planning through 80", "You’d have about $363,000 left to live on.", undefined],
    ]);
    // Too little to live on, so it waits, and the last five years cost $12,000 too.
    expect(says(plan(9_600)).slice(1)).toEqual([
      [75, "A change in living costs", "Not counted yet. It would leave only $800 a month to live on, instead of $1,500.", undefined],
      [80, "You’re planning through 80", "You’d have about $345,000 left to live on.", undefined],
    ]);
  });
  it("says when the money runs out, and what's still tied up", () => {
    const found = says({ ...still, throughAge: 95 });
    expect(found.find(([, title]) => title === "The money runs out")).toEqual([90, "The money runs out", "There’s still $250,000 in property, but nothing left to spend unless you sell it.", undefined]);
  });
  it("puts a loan's last payment in today's dollars once prices have moved on", () => {
    const owing = (months: number) => ({ ...facts, debts: [{ id: 1, budgetId: 1, name: "Cabin loan", balance: 1_000 * months, rate: 0, payment: 1_200, months, escrow: 200, assetId: null }] });
    const paid = (months: number) => says({ ...still, inflation: 3, throughAge: 90 }, owing(months)).find(([, title]) => title === "Cabin loan is paid off")?.[2];
    expect(paid(24)).toBe("That’s $1,000 a month you no longer pay.");
    expect(paid(120)).toBe("That’s $1,000 a month you no longer pay, about $744 in today’s dollars.");
  });
  it("says why retirement accounts start to be used", () => {
    const start = (age: number, cash: number) => {
      const whose = { ...facts, birthYear: facts.year - age, cash, holdings: [{ ...facts.holdings[0], id: 8, kind: "pretax" as const, use: null }] };
      return says({ ...still, retirementAge: age, throughAge: 80, healthInsurance: 0 }, whose).find(([, title]) => title === "You start using retirement accounts")?.slice(0, 3);
    };
    // Plenty of cash, so nothing comes out until the law says so.
    expect(start(70, 900_000)).toEqual([73, "You start using retirement accounts", "The law has you take some out every year from here on."]);
  });
  it("says what stopping work would take", () => {
    const working = { ...facts, birthYear: 1965, workPay: 2_000, takeHome: 2_500, holdings: [] };
    expect(says({ ...still, retirementAge: 65, healthInsurance: 0 }, working)[0]).toEqual([65, "You stop working", "You’d need about $1,709 a month. Other income covers $500 of it, and savings cover the rest.", undefined]);
  });
});
