import { describe, expect, it } from "vitest";
import type { RetirementFacts } from "./facts";
import { outlook, type Lever, type Outlook } from "./insights";
import { STARTING_PLAN, type RetirementPlan } from "./plan";
import { project } from "./project";
import { ageRange, changeWords, effectWords, eventWords, leverTitle, roughly, stageTitle, standingDetail, typicalMonth } from "./words";

const facts: RetirementFacts = {
  year: 2027, birthYear: 1957, cash: 240_000, cards: 0, holdings: [{ id: 3, budgetId: 1, name: "Lake house", value: 250_400, growth: 2, kind: "kept", byName: false, property: true }], debts: [], lasting: [{ name: "Pension", monthly: 500, assetId: null, socialSecurity: false }],
  workPay: 0, workGross: 0, takeHome: 500, budget: 1_500, goalFunding: 0, paycheckSaving: 0, goalSaving: 0,
};
const still: RetirementPlan = { ...STARTING_PLAN, retirementAge: 65, throughAge: 80, growth: 0, cashGrowth: 0, inflation: 0, tax: 0, socialSecurity: "none" };
const range = (expected: number | null, cautious: number | null, now = 45) => ageRange({ earliest: { expected, cautious } } as Outlook, now);

describe("the answer in words", () => {
  it("gives a range, one age, or says there isn't one", () => {
    expect(range(63, 67)?.title).toBe("Around 63 to 67");
    expect(range(63, 63)?.title).toBe("Around 63");
    expect(range(63, null)?.title).toBe("63 at the earliest");
    expect(range(null, null)?.title).toBe("Not by 80, as things stand");
    expect(range(45, 45)?.title).toBe("You could stop now");
    expect(range(45, 52)?.title).toBe("Between now and 52");
    expect(range(45, 52)?.detail).toMatch(/last from now if .* and from 52 even if/);
    expect(ageRange({ earliest: null } as Outlook, 70)).toBeNull();
  });
  it("names the age the money runs out", () => {
    const now = outlook(facts, { ...still, throughAge: 95 });
    expect(now.expected.runsOut).toBe(90);
    expect(standingDetail(now, still)).toBe("Your money would run out when you’re about 90, and you’re planning through 95.");
    expect(standingDetail(outlook(facts, still), still)).toMatch(/^Your money lasts through 80, even if/);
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
    expect(eventWords({ id: "a", type: "liquidation", year: 2030, assetId: 3 }, facts)).toEqual({ title: "Sell Lake house", amount: "Worth $250,000 today", past: false });
    expect(eventWords({ id: "a", type: "liquidation", year: 2030, assetId: 99 }, facts).amount).toBe("Doesn’t count");
    expect(eventWords({ id: "a", type: "windfall", year: 2020, amount: 5_000, description: "Inheritance" }, facts)).toEqual({ title: "Inheritance", amount: "+$5,000", past: true });
  });
});

describe("a typical month", () => {
  it("adds up, without that year's one-time costs", () => {
    const { points } = project(facts, { ...still, events: [{ id: "a", type: "one_time_expense", year: 2027, amount: 30_000 }] });
    const stage = { point: points[0], why: "retired" as const };
    expect(stageTitle(stage, 60)).toBe("At 70, when you retire");
    expect(stageTitle(stage, 70)).toBe("Now, at 70");
    expect(typicalMonth(stage)).toMatchObject({ total: 1_500, otherIncome: 500, savings: 1_000, unmet: 0, extra: 0 });
  });
  it("says what isn't covered", () => {
    const { points } = project({ ...facts, cash: 0 }, still);
    expect(typicalMonth({ point: points[0], why: "retired" })).toMatchObject({ total: 1_500, otherIncome: 500, savings: 0, unmet: 1_000 });
  });
});
