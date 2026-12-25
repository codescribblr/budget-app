import { describe, expect, it } from "vitest";
import { addGap, seedStep, findGaps, habitsFrom } from "../catalog";
import { buildFunding, moneyOnHand } from "../funding";
import { answersSchema, buildRecords, setupProblem } from "../payload";
import { removePlanLine } from "../ai";
import { applyTrims, buildPlan, monthlyIncome, parseAmount, proposeTrims, yearlyPace } from "../plan";
import { nextDueDate, upcomingPayday, monthsBetween, addMonths, isDate } from "../schedule";
import { emptyAnswers, type SetupAnswers } from "../types";

const today = "2026-06-10";
const free = { yearlyEnvelopes: false }, premium = { yearlyEnvelopes: true };
const base = (patch: Partial<SetupAnswers> = {}): SetupAnswers => ({
  ...emptyAnswers(), path: "questions", noCards: true,
  accounts: [{ id: "a1", name: "Checking", type: "checking", balance: "1,240.50", purpose: "everyday" }],
  income: [{ id: "i1", name: "Job", amount: "1500", frequency: "bi-weekly", nextDate: "2026-06-19", varies: false }],
  bills: [{ id: "b1", name: "Rent", amount: "1100", dueDay: "1" }, { id: "b2", name: "Phone", amount: "60", dueDay: "15" }],
  spending: [{ id: "s1", key: "groceries", name: "Groceries", amount: "400" }, { id: "s2", key: "fun", name: "Fun money", amount: "90", origin: "guess" }],
  ...patch,
});
const total = (plan: { envelopes: { monthly: number }[] }) => Math.round(plan.envelopes.reduce((sum, row) => sum + row.monthly * 100, 0)) / 100;

describe("dates", () => {
  it("finds the next due date, including today and short months", () => {
    expect(nextDueDate(10, today)).toBe("2026-06-10");
    expect(nextDueDate(9, today)).toBe("2026-07-09");
    expect(nextDueDate(31, "2026-02-03")).toBe("2026-02-28");
    expect(nextDueDate(1, "2026-12-25")).toBe("2027-01-01");
  });
  it("rolls a past payday forward on its own schedule", () => {
    expect(upcomingPayday("2026-05-22", "bi-weekly", today)).toBe("2026-06-19");
    expect(upcomingPayday("2026-06-05", "weekly", today)).toBe("2026-06-12");
    expect(upcomingPayday("2026-05-31", "monthly", today)).toBe("2026-06-30");
    expect(upcomingPayday("2026-05-15", "semi-monthly", today)).toBe("2026-06-15");
    expect(upcomingPayday("2026-06-10", "monthly", today)).toBe("2026-07-10");
    expect(upcomingPayday("soon", "monthly", today)).toBeNull();
  });
  it("counts across years and rejects impossible dates", () => {
    expect(monthsBetween("2026-12", "2027-03")).toBe(3);
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(isDate("2026-02-30")).toBe(false);
  });
});

describe("amounts people type", () => {
  it("accepts ordinary money text and refuses anything unclear", () => {
    expect(["$1,200", "45.5", " 80 ", "-20", ".5"].map(parseAmount)).toEqual([1200, 45.5, 80, -20, 0.5]);
    expect(["", "abc", "1.234", "1e5", "12 or 15"].map(parseAmount)).toEqual([null, null, null, null, null]);
  });
  it("plans every-two-weeks pay on two paychecks, like the rest of the app", () => {
    expect(monthlyIncome(base().income)).toBe(3000);
    expect(monthlyIncome([{ ...base().income[0], amount: "600", frequency: "weekly" }])).toBe(2600);
    expect(monthlyIncome([{ ...base().income[0], amount: "2000", frequency: "semi-monthly" }])).toBe(4000);
  });
});

describe("the plan", () => {
  it("gives every dollar a job and never plans more than comes in", () => {
    const plan = buildPlan(base(), today, free);
    expect(plan.income).toBe(3000);
    expect(plan.left).toBe(0);
    expect(total(plan)).toBe(3000);
    expect(plan.envelopes.map((row) => row.name)).toEqual(["Rent", "Phone", "Groceries", "Fun money", "Emergency fund", "Things I forgot"]);
  });
  it("reports a shortfall instead of hiding it", () => {
    const plan = buildPlan(base({ bills: [{ id: "b1", name: "Rent", amount: "2900", dueDay: "1" }] }), today, free);
    expect(plan.left).toBe(-390);
    expect(plan.envelopes.some((row) => row.group === "savings")).toBe(false);
  });
  it("only proposes smaller guesses, never amounts someone typed", () => {
    const answers = base({ bills: [{ id: "b1", name: "Rent", amount: "2560", dueDay: "1" }] });
    const plan = buildPlan(answers, today, free), { trims, short } = proposeTrims(answers, plan, today);
    expect(trims.map((trim) => trim.name)).toEqual(["Fun money"]);
    expect(short).toBe(0);
    const after = buildPlan(applyTrims(answers, trims), today, free);
    expect(after.left).toBe(0);
    expect(after.envelopes.find((row) => row.name === "Groceries")!.monthly).toBe(400);
  });
  it("says how much is still missing when trimming is not enough", () => {
    const answers = base({ bills: [{ id: "b1", name: "Rent", amount: "2900", dueDay: "1" }] });
    expect(proposeTrims(answers, buildPlan(answers, today, free), today).short).toBeGreaterThan(300);
  });
  it("drops a savings envelope that was removed instead of leaving it at $0", () => {
    const answers = removePlanLine(base(), "save:cushion");
    expect(buildPlan(base(), today, free).envelopes.map((row) => row.key)).toContain("save:cushion");
    expect(buildPlan(answers, today, free).envelopes.map((row) => row.key)).not.toContain("save:cushion");
  });
  it("does not squeeze the same guess again when asked twice", () => {
    const answers = base({ bills: [{ id: "b1", name: "Rent", amount: "2900", dueDay: "1" }] });
    const once = applyTrims(answers, proposeTrims(answers, buildPlan(answers, today, free), today).trims);
    expect(proposeTrims(once, buildPlan(once, today, free), today).trims).toEqual([]);
  });
  it("catches up in time for a yearly cost that is already close", () => {
    const row = { id: "y1", name: "Car insurance", amount: "600", every: "half" as const, nextMonth: "2026-09" };
    expect(yearlyPace(row, today)).toMatchObject({ monthly: 200, usual: 100, catchUp: true });
    expect(yearlyPace({ ...row, every: "year", nextMonth: "" }, today)).toMatchObject({ monthly: 50, catchUp: false });
    expect(yearlyPace({ ...row, nextMonth: "2026-01" }, today).due).toBe("2026-07");
    const plan = buildPlan(base({ yearly: [row] }), today, premium);
    expect(plan.envelopes.find((entry) => entry.group === "yearly")).toMatchObject({ monthly: 200, type: "monthly_expense" });
  });
  it("uses the yearly envelope type only where it is available and accurate", () => {
    const yearly = [{ id: "y1", name: "Gifts", amount: "600", every: "year" as const, nextMonth: "" }];
    expect(buildPlan(base({ yearly }), today, premium).envelopes.find((row) => row.group === "yearly")).toMatchObject({ type: "accumulation", annual: 600, monthly: 50 });
    expect(buildPlan(base({ yearly }), today, free).envelopes.find((row) => row.group === "yearly")).toMatchObject({ type: "monthly_expense", monthly: 50 });
  });
  it("puts extra money on the smallest card when paying off debt", () => {
    const card = (id: string, owed: string, payment: string) => ({ id, name: id, owed, limit: "5000", payoff: "carry" as const, payment, dueDay: "20" });
    const plan = buildPlan(base({ noCards: false, focus: "debt", cards: [card("Big", "4000", "90"), card("Small", "700", "35")] }), today, free);
    const big = plan.envelopes.find((row) => row.name === "Pay off Big")!, small = plan.envelopes.find((row) => row.name === "Pay off Small")!;
    expect(big.monthly).toBe(90);
    expect(small.monthly).toBeGreaterThan(35);
    expect(small.minimum).toBe(35);
    expect(plan.left).toBe(0);
  });
  it("keeps a savings amount someone chose and shows money without a job", () => {
    const plan = buildPlan(base({ savings: { cushion: "0", emergency: "100", goal: null, debt: null } }), today, free);
    expect(plan.left).toBe(1250);
  });
  it("never creates two envelopes with one name", () => {
    const plan = buildPlan(base({ bills: [{ id: "b1", name: "Loan", amount: "10", dueDay: "" }, { id: "b2", name: "loan", amount: "20", dueDay: "" }] }), today, free);
    expect(plan.envelopes.slice(0, 2).map((row) => row.name)).toEqual(["Loan", "loan (2)"]);
  });
});

describe("the first funding", () => {
  it("covers bills due before payday, then daily needs, and never spends more than is there", () => {
    const answers = base(), plan = buildPlan(answers, today, free), funding = buildFunding(answers, plan, today);
    const amount = (name: string) => funding.amounts[plan.envelopes.find((row) => row.name === name)!.key];
    expect(funding.available).toBe(1240.5);
    expect(amount("Phone")).toBe(60);
    expect(amount("Groceries")).toBeGreaterThanOrEqual(119);
    expect(funding.total + funding.left).toBeCloseTo(funding.available, 2);
    expect(funding.left).toBeGreaterThanOrEqual(0);
    expect(funding.uncovered).toEqual([]);
  });
  it("never pays extra on a card before rent and food are covered", () => {
    const answers = base({ noCards: false, focus: "debt", accounts: [{ id: "a1", name: "Checking", type: "checking", balance: "640", purpose: "everyday" }],
      cards: [{ id: "c", name: "Visa", owed: "1800", limit: "", payoff: "carry", payment: "45", dueDay: "" }] });
    const plan = buildPlan(answers, today, free), funding = buildFunding(answers, plan, today);
    expect(plan.envelopes.find((row) => row.key === "card:c")!.monthly).toBeGreaterThan(45);
    expect(funding.amounts["card:c"]).toBe(45);
    expect(funding.amounts["bill:b1"]).toBeGreaterThan(300);
  });
  it("names the bill that today’s money cannot cover", () => {
    const answers = base({ accounts: [{ id: "a1", name: "Checking", type: "checking", balance: "300", purpose: "everyday" }],
      bills: [{ id: "b1", name: "Rent", amount: "1100", dueDay: "15" }] });
    const plan = buildPlan(answers, today, free), funding = buildFunding(answers, plan, today);
    expect(funding.uncovered).toEqual([{ key: "bill:b1", name: "Rent", short: 919, dueDate: "2026-06-15" }]);
    // Food until payday comes first, even when rent is short.
    expect(funding.amounts[plan.envelopes.find((row) => row.name === "Groceries")!.key]).toBe(119);
    expect(funding.left).toBe(0);
  });
  it("starts on a big bill due right after payday before bills with no date", () => {
    const answers = base({ income: [{ id: "i", name: "Pay", amount: "2000", frequency: "semi-monthly", nextDate: "2026-06-15", varies: false }], spending: [],
      accounts: [{ id: "a1", name: "Checking", type: "checking", balance: "900", purpose: "everyday" }],
      bills: [{ id: "b1", name: "Mortgage", amount: "2300", dueDay: "16" }, { id: "b2", name: "Water", amount: "70", dueDay: "" }] });
    const funding = buildFunding(answers, buildPlan(answers, "2026-06-10", free), "2026-06-10");
    expect(funding.amounts["bill:b1"]).toBe(900);
    expect(funding.amounts["bill:b2"]).toBe(0);
    expect(funding.uncovered).toEqual([]);
  });
  it("sets aside cards paid in full and leaves carried debt out", () => {
    const card = (payoff: "full" | "carry") => ({ id: payoff, name: payoff, owed: "400", limit: "", payoff, payment: "25", dueDay: "" });
    expect(moneyOnHand(base({ noCards: false, cards: [card("full"), card("carry")] }))).toBe(840.5);
  });
  it("starts set-aside savings in its own envelope and never spends it on bills", () => {
    const answers = base({ accounts: [...base().accounts, { id: "a2", name: "Savings", type: "savings", balance: "2000", purpose: "emergency" }] });
    const plan = buildPlan(answers, today, free);
    expect(moneyOnHand(answers)).toBe(1240.5);
    expect(plan.envelopes.find((row) => row.name === "Emergency fund")!.opening).toBe(2000);
  });
  it("funds nothing when money is already overspent", () => {
    const answers = base({ accounts: [{ id: "a1", name: "Checking", type: "checking", balance: "-40", purpose: "everyday" }] });
    const funding = buildFunding(answers, buildPlan(answers, today, free), today);
    expect(funding.total).toBe(0);
    expect(funding.left).toBe(-40);
  });
});

describe("records and saved drafts", () => {
  it("creates records whose money adds up to the accounts", () => {
    const answers = base({ noCards: false, cards: [{ id: "c1", name: "Visa", owed: "240.50", limit: "100", payoff: "full", payment: "", dueDay: "" }] });
    const { records, funding } = buildRecords(answers, today, free);
    expect(setupProblem(answers, today, free)).toBeNull();
    expect(records.cards[0]).toMatchObject({ owed: 240.5, limit: 240.5, carried: false });
    expect(records.income[0]).toMatchObject({ annual: 39000, includeExtra: false });
    expect(records.envelopes.reduce((sum, row) => sum + row.fund, 0)).toBeCloseTo(funding.total, 2);
    expect(funding.total + funding.left).toBeCloseTo(1000, 2);
  });
  it("explains what is missing", () => {
    expect(setupProblem(base({ accounts: [] }), today, free)).toMatch(/at least one account/);
    expect(setupProblem(base({ income: [] }), today, free)).toMatch(/bring home/);
    expect(setupProblem(base({ funding: { "bill:b1": "99999" } }), today, free)).toMatch(/more into envelopes/);
  });
  it("accepts a real draft and refuses an oversized one", () => {
    expect(answersSchema.safeParse(base()).success).toBe(true);
    expect(answersSchema.safeParse({ ...base(), story: "x".repeat(5000) }).success).toBe(false);
  });
});

describe("suggestions", () => {
  const home = { ...emptyAnswers().household, adults: 2 as const, kids: 2, home: "rent" as const, car: true, pets: false };
  it("seeds only what fits this household, once", () => {
    const answers = { ...emptyAnswers(), household: { ...home, habits: ["childcare", "gym"], habitsAsked: true } };
    const once = seedStep(answers, "bills", 5000, today);
    expect(once.bills.map((row) => row.key)).toEqual(["rent", "electric", "internet", "phone", "car-insurance", "childcare", "gym"]);
    const removed = { ...once, bills: once.bills.slice(1) };
    expect(seedStep(removed, "bills", 5000, today)).toBe(removed);
  });
  it("does not double a row a story or statement already added", () => {
    const answers = { ...emptyAnswers(), household: home, bills: [{ id: "x", name: "Power bill", amount: "140", dueDay: "", origin: "story" as const }] };
    expect(seedStep(answers, "bills", 5000, today).bills.filter((row) => /power|electric/i.test(row.name))).toHaveLength(1);
  });
  it("scales eating out to how often it happens", () => {
    const guess = (eatingOut: "rarely" | "daily") => Number(seedStep({ ...emptyAnswers(), household: { ...home, eatingOut } }, "spending", 5000, today).spending.find((row) => row.key === "eating-out")!.amount);
    expect(guess("daily")).toBeGreaterThan(guess("rarely") * 3);
  });
  it("asks about forgotten costs, but not about chips left untapped", () => {
    const answers = { ...emptyAnswers(), household: { ...home, habitsAsked: true }, bills: [{ id: "r", name: "Rent", amount: "900", dueDay: "1" }] };
    const keys = findGaps(answers).map((gap) => gap.key);
    expect(keys).toContain("car-insurance");
    expect(keys).not.toContain("childcare");
    expect(keys).not.toContain("student-loan");
  });
  it("asks about a suggested bill that was left blank, and fills that same row", () => {
    const answers = { ...emptyAnswers(), household: { ...home, habitsAsked: true, home: "own" as const }, bills: [{ id: "m", key: "mortgage", name: "Mortgage", amount: "", dueDay: "" }] };
    const gap = findGaps(answers).find((entry) => entry.key === "mortgage")!;
    expect(addGap(answers, gap, 4000, today)).toMatchObject({ rowId: "m", answers: { bills: [{ id: "m" }] } });
  });
  it("pre-taps chips from rows that already exist", () => {
    expect(habitsFrom({ ...emptyAnswers(), bills: [{ id: "g", key: "gym", name: "Gym", amount: "30", dueDay: "" }], yearly: [{ id: "v", key: "vacation", name: "Trip", amount: "1", every: "year", nextMonth: "" }] })).toEqual(["gym", "travel"]);
  });
});
