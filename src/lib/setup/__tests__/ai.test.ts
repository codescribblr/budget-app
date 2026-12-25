import { describe, expect, it } from "vitest";
import { amountsIn, applyChanges, factsSchema, mergeStory, parseJson, readChanges, redact, setPlanAmount } from "../ai";
import { buildPlan } from "../plan";
import { emptyAnswers } from "../types";

const today = "2026-06-10";
const facts = (value: unknown) => factsSchema.parse(value);

describe("what leaves the app", () => {
  it("removes account numbers, social security numbers, and emails", () => {
    expect(redact("acct 000123456789, ssn 123-45-6789, me@example.com, rent 1250 due 1st")).toBe("acct [number removed], ssn [number removed], [email removed], rent 1250 due 1st");
    expect(redact("I make 1500 and pay 450 and 120")).toBe("I make 1500 and pay 450 and 120");
  });
});
describe("checking AI against what was said", () => {
  it("finds amounts in digits and words", () => {
    const found = amountsIn("I make $1,850 every two weeks, rent is twelve hundred, about 1.5k saved, two hundred fifty for food");
    for (const value of [1850, 1200, 1500, 250]) expect(found.has(value)).toBe(true);
    expect(found.has(1100)).toBe(false);
  });
  it("flags a number the person never gave", () => {
    const answers = { ...emptyAnswers(), story: "Rent is 1200. I pay for electricity too." };
    const { answers: next } = mergeStory(answers, facts({ bills: [{ name: "Rent", amount: 1200, dueDay: 1 }, { name: "Electricity", amount: 140 }] }), today);
    expect(next.bills[0].check).toBeUndefined();
    expect(next.bills[1]).toMatchObject({ amount: "140", check: true });
  });
  it("converts weekly spending in code and refuses to turn a salary into take-home pay", () => {
    const answers = { ...emptyAnswers(), story: "100 a week on groceries. I make 52000 a year." };
    const { answers: next } = mergeStory(answers, facts({ spending: [{ name: "Groceries", amount: 100, per: "week" }], income: [{ name: "Job", amount: 52000, basis: "year", frequency: "bi-weekly" }] }), today);
    expect(next.spending[0]).toMatchObject({ key: "groceries", amount: "433" });
    expect(next.income[0]).toMatchObject({ amount: "", check: true });
  });
  it("keeps typed answers, replaces only earlier story rows, and drops bad rows", () => {
    const answers = { ...emptyAnswers(), story: "rent 900", bills: [{ id: "1", name: "Rent", amount: "950", dueDay: "3", origin: "you" as const }, { id: "2", name: "Old", amount: "5", dueDay: "", origin: "story" as const }] };
    const { answers: next } = mergeStory(answers, facts({ bills: [{ name: "Rent", amount: 900 }, { name: "" }, "nonsense", { name: "Gym", amount: -4 }] }), today);
    expect(next.bills.map((row) => [row.name, row.amount])).toEqual([["Rent", "950"], ["Gym", ""]]);
  });
  it("reads JSON with or without a code fence", () => {
    expect(parseJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => parseJson("Sorry, I can’t")).toThrow();
  });
});
describe("changing a plan in words", () => {
  const answers = { ...emptyAnswers(), noCards: true, income: [{ id: "i", name: "Job", amount: "3000", frequency: "monthly" as const, nextDate: "", varies: false }],
    bills: [{ id: "b", name: "Rent", amount: "1000", dueDay: "1" }], spending: [{ id: "s", name: "Groceries", amount: "400", origin: "guess" as const }], yearly: [{ id: "y", name: "Gifts", amount: "600", every: "year" as const, nextMonth: "" }] };
  const plan = buildPlan(answers, today, { yearlyEnvelopes: false });
  it("describes changes from our own figures and ignores envelopes that do not exist", () => {
    const proposal = readChanges({ reply: "Done.", changes: [{ op: "set", key: "spend:s", monthly: 500 }, { op: "set", key: "bill:nope", monthly: 1 }, { op: "add", group: "bills", name: "Gym", amount: 30 }, { op: "steal" }] }, plan);
    expect(proposal.lines).toEqual(["Groceries: $400 → $500 a month", "Add Gym: $30 a month"]);
    const next = buildPlan(applyChanges(answers, proposal.changes, plan), today, { yearlyEnvelopes: false });
    expect(next.envelopes.find((row) => row.name === "Groceries")!.monthly).toBe(500);
    expect(next.left).toBe(0);
  });
  it("changes a yearly cost by changing its full amount", () => {
    const next = setPlanAmount(answers, "yearly:y", "25", plan);
    expect(next.yearly[0].amount).toBe("300");
    expect(buildPlan(next, today, { yearlyEnvelopes: false }).envelopes.find((row) => row.group === "yearly")!.monthly).toBe(25);
  });
});
