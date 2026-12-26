import { describe, expect, it } from "vitest";
import { readOldBudget } from "@/lib/import/budget-apps/read";
import { openOldBudget } from "@/lib/import/budget-apps/tables";
import { csv, file, household, today, ynabZip, type Entry } from "@/lib/import/budget-apps/__tests__/fixtures";
import { buildFunding, moneyOnHand } from "../funding";
import { applyMove, planMove, type MoveRow, joinRows, moveTo } from "../move";
import { answersSchema, moveResult } from "../payload";
import { buildPlan, yearlyPace } from "../plan";
import { emptyAnswers } from "../types";

const read = async (...files: File[]) => readOldBudget((await openOldBudget(files))!);
const find = (rows: MoveRow[], name: string) => rows.find((row) => row.names.some((old) => old.includes(name)))!;
const monarch = (rows: Entry[]) => file("a.csv", csv([["Date", "Merchant", "Category", "Account", "Original Statement", "Notes", "Amount", "Tags"], ...rows.map((row) => [row.date, row.payee, row.category, "Checking", "", "", row.amount, ""])]));
const steady = (category: string, amount: number, day: string, months: string[]): Entry[] => months.map((month) => ({ date: `${month}-${day}`, payee: category, group: "", category, amount: -amount }));
const spring = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08"];

describe("a better budget from an old one", () => {
  it("uses real spending, and says why", async () => {
    const { rows, notes, overspent } = planMove(await read(ynabZip()), today);
    expect(find(rows, "Rent")).toMatchObject({ list: "bills", name: "Rent", key: "rent", amount: 1450, dueDay: 1 });
    expect(find(rows, "Electric")).toMatchObject({ list: "bills", dueDay: 9 });
    const food = find(rows, "Groceries");
    expect(food).toMatchObject({ list: "spending", planned: 400 });
    expect(food.amount).toBeGreaterThan(500);
    expect(food.reason).toContain("You planned $400 but usually spend about $5");
    expect(find(rows, "Fuel")).toMatchObject({ list: "spending", key: "gas", amount: 85, reason: "Your plan matches what you spend" });
    expect(find(rows, "Christmas")).toMatchObject({ list: "yearly", key: "holidays", amount: 640, nextMonth: "2026-12", held: 450 });
    expect(find(rows, "Auto insurance")).toMatchObject({ list: "yearly", every: "half", nextMonth: "2026-11", held: 420 });
    expect(find(rows, "Pottery")).toMatchObject({ list: "leave", reason: "Never used" });
    expect(find(rows, "Emergency fund")).toMatchObject({ list: "saving", amount: 100, held: 4000 });
    expect(overspent).toEqual(["Restaurants"]);
    expect(notes[0].title).toMatch(/You spend about \$\d+ more a month than you planned/);
  });
  it("combines small overlapping categories and can put them back", async () => {
    const { rows } = planMove(await read(ynabZip()), today);
    const shows = find(rows, "Netflix"), eating = find(rows, "Takeout");
    expect(shows).toMatchObject({ name: "Subscriptions", list: "bills", amount: 27.48 });
    expect(shows.parts!.map((row) => row.name)).toEqual(["Netflix", "Spotify"]);
    expect(eating.from).toHaveLength(2);
    expect(eating.held).toBe(3);
  });
  it("loses no category: each is an envelope, part of one, or listed as left behind", async () => {
    const budget = await read(ynabZip()), { rows } = planMove(budget, today);
    const placed = rows.flatMap((row) => row.from).sort();
    expect(placed).toEqual([...budget.categories.values()].filter((item) => item.role === "spend").map((item) => item.key).sort());
  });
  it("ignores one unusually big month and the unfinished one", async () => {
    const rows = [...spring, "2026-03"].flatMap((month) => [1, 2, 3, 4, 5].map((week): Entry => ({ date: `${month}-0${week}`, payee: "Market", group: "", category: "Groceries", amount: month === "2026-06" ? -400 : -80 })));
    rows.push({ date: "2026-09-01", payee: "Market", group: "", category: "Groceries", amount: -5 });
    const food = find(planMove(await read(monarch(rows)), today).rows, "Groceries");
    expect(food.amount).toBe(400);
    expect(food.reason).toContain("one unusually big month");
  });
  it("does not stretch a short file into a full month", async () => {
    const rows = [1, 2, 3].map((day): Entry => ({ date: `2026-09-1${day}`, payee: "Market", group: "", category: "Groceries", amount: -20 }));
    expect(find(planMove(await read(monarch(rows)), today).rows, "Groceries")).toMatchObject({ amount: 60, reason: "$60 spent so far" });
  });
  it("does not call a new monthly bill a yearly one", async () => {
    const rows = [...household().filter((row) => row.group === "Everyday"), ...steady("Orchestra lessons", 60, "11", spring)];
    expect(find(planMove(await read(monarch(rows)), today).rows, "Orchestra")).toMatchObject({ list: "bills", amount: 60, dueDay: 11 });
  });
  it("does not turn a yearly bill into a monthly one when the files are short", async () => {
    // Five months, as EveryDollar gives them: planned and paid once, in May.
    const food = spring.flatMap((month) => steady("Groceries", 500, "10", [month])), paid = [...food, ...steady("Homeowners policy", 960, "11", ["2026-05"])];
    const files = spring.flatMap((month) => [
      file(`x-${month.slice(5)}-2026-EveryDollar-BudgetItems.csv`, csv([["Group", "Item", "Planned", "Spent", "Remaining"], ["Food", "Groceries", 500, -500, 0], ["Insurance", "Homeowners policy", month === "2026-05" ? 960 : 0, month === "2026-05" ? -960 : 0, 0]])),
      file(`x-${month.slice(5)}-2026-EveryDollar-Transactions.csv`, csv([["Group", "Item", "Type", "Date", "Merchant", "Account", "Amount", "Note"], ...paid.filter((row) => row.date.startsWith(month)).map((row) => [row.category === "Groceries" ? "Food" : "Insurance", row.category, "Expense", `${row.date.slice(5, 7)}/${row.date.slice(8)}/2026`, "Store", "Checking", row.amount, ""])]))]);
    const yearly = { list: "yearly", amount: 960, every: "year", nextMonth: "2027-05", reason: "$960 in May, so we guessed it’s yearly" };
    expect(find(planMove(await read(...files), today).rows, "Homeowners")).toMatchObject(yearly);
    // The same without any planned amounts to go on.
    expect(find(planMove(await read(monarch(paid)), today).rows, "Homeowners")).toMatchObject(yearly);
  });
  it("does not call everyday or brand new spending yearly", async () => {
    const food = steady("Groceries", 500, "10", spring), rows = planMove(await read(monarch([...food, ...steady("Clothing", 90, "05", ["2026-05"]), ...steady("Orchestra lessons", 60, "11", ["2026-08"])])), today).rows;
    expect(find(rows, "Clothing").list).toBe("spending");
    expect(find(rows, "Orchestra").list).not.toBe("yearly");
  });
  it("uses the new price when a bill went up", async () => {
    const rows = [...steady("Rent", 1200, "01", [...spring, "2026-03"].slice(0, 3).concat("2026-03")), ...steady("Rent", 1300, "01", ["2026-07", "2026-08"])];
    expect(find(planMove(await read(monarch(rows)), today).rows, "Rent")).toMatchObject({ list: "bills", amount: 1300 });
  });
  it("lets go of something tried once", async () => {
    expect(find(planMove(await read(ynabZip()), today).rows, "Ski trips")).toMatchObject({ list: "leave", reason: "Only $20 since October 2025" });
  });
  it("nets refunds and keeps income out of the envelopes", async () => {
    const rows: Entry[] = [...spring.flatMap((month) => [...steady("Clothing", 100, "05", [month]), { date: `${month}-09`, payee: "Clothing", group: "", category: "Clothing", amount: 40 }]), ...spring.map((month) => ({ date: `${month}-01`, payee: "Acme", group: "", category: "Paychecks", amount: 3000 }))];
    const { rows: suggested } = planMove(await read(monarch(rows)), today);
    expect(find(suggested, "Clothing").amount).toBe(60);
    expect(suggested).toHaveLength(1);
  });
  it("starts from a plain list too", async () => {
    const { rows } = planMove(await read(file("list.csv", "Category,Amount\nRent,1450\nGroceries,500\nChristmas,50\n")), today);
    expect(rows.map((row) => [row.name, row.list, row.amount])).toEqual([["Rent", "bills", 1450], ["Groceries", "spending", 500], ["Christmas", "yearly", 600]]);
  });
});

describe("putting it in the plan", () => {
  const build = async () => {
    const budget = await read(ynabZip()), { rows } = planMove(budget, today);
    return { budget, rows, answers: applyMove(emptyAnswers(), budget, rows, today, { history: true }) };
  };
  it("fills in accounts, cards, pay and home without asking again", async () => {
    const { answers } = await build();
    expect(answers.accounts.map((row) => [row.name, row.type, row.purpose])).toEqual([["Everyday Checking", "checking", "everyday"], ["Rainy Day Savings", "savings", "everyday"]]);
    expect(answers.cards).toMatchObject([{ name: "Rewards Visa" }]);
    expect(answers.income).toMatchObject([{ name: "Acme Payroll", amount: "2100", frequency: "semi-monthly" }]);
    expect(answers.household).toMatchObject({ home: "rent", car: true });
    expect(answersSchema.safeParse(answers).success).toBe(true);
  });
  it("puts each envelope's money back without inventing any", async () => {
    const { answers } = await build(), plan = buildPlan(answers, today, { yearlyEnvelopes: true }), funding = buildFunding(answers, plan, today);
    expect(funding.total).toBeLessThanOrEqual(Math.max(0, moneyOnHand(answers)));
    expect(plan.envelopes.find((row) => row.name === "Emergency fund")).toMatchObject({ key: "save:emergency", monthly: 100, held: 4000 });
    expect(plan.envelopes.filter((row) => /emergency/i.test(row.name))).toHaveLength(1);
    expect(funding.amounts["save:emergency"]).toBeGreaterThan(0);
    // Christmas is on track, so it is not asked to catch up from zero.
    expect(plan.envelopes.find((row) => row.name === "Christmas")!.monthly).toBeLessThan(100);
  });
  it("fills what is short only when asked, and only from money that is really there", async () => {
    const { answers } = await build(), plan = buildPlan(answers, today, { yearlyEnvelopes: true });
    const rich = { ...answers, accounts: answers.accounts.map((row, index) => index ? row : { ...row, balance: "20000" }) }, left = buildFunding(rich, plan, today), filled = buildFunding(rich, plan, today, { fill: true });
    expect(left.left).toBeGreaterThan(0);
    for (const row of plan.envelopes) expect(filled.amounts[row.key]).toBeGreaterThanOrEqual(left.amounts[row.key]);
    expect(filled.amounts[plan.envelopes.find((row) => row.name === "Restaurants" || row.name === "Eating out")!.key]).toBeGreaterThan(3);
    expect(filled.total).toBeLessThanOrEqual(filled.available);
  });
  it("combines, moves and keeps every dollar and old name", async () => {
    const { rows } = await build(), fuel = rows.find((row) => /fuel/i.test(row.name))!, food = rows.find((row) => row.name === "Groceries")!, both = joinRows(food, fuel);
    expect(both.held).toBeCloseTo(food.held + fuel.held, 2);
    expect(new Set(both.from)).toEqual(new Set([...food.from, ...fuel.from]));
    expect(both.amount).toBeCloseTo(food.amount + fuel.amount, 2);
    expect(moveTo(food, "leave")).toMatchObject({ list: "leave", from: food.from, held: food.held });
    expect(moveTo(food, "yearly").amount).toBeGreaterThan(food.amount);
  });
  it("can be redone without doubling anything", async () => {
    const { budget, rows, answers } = await build(), again = applyMove(answers, budget, rows.map((row) => row.name === "Rent" ? { ...row, list: "leave" as const } : row), today, { history: false });
    expect(again.bills.length).toBe(answers.bills.length - 1);
    expect(again.spending.length).toBe(answers.spending.length);
    expect(again.accounts.length).toBe(answers.accounts.length);
    expect(again.move!.links.some((link) => link.old.includes("rent"))).toBe(false);
  });
  it("remembers where history goes by name", async () => {
    const { answers } = await build(), result = moveResult(answers, buildPlan(answers, today, { yearlyEnvelopes: true }))!;
    expect(result.links.filter((link) => link.envelope === "Subscriptions")).toHaveLength(2);
    expect(result.accounts).toContainEqual({ old: "Rewards Visa", name: "Rewards Visa", card: true });
    expect(result.links.some((link) => link.old.includes("pottery"))).toBe(false);
  });
  it("counts saved money toward a yearly cost", () => {
    const row = { id: "a", name: "Christmas", amount: "600", every: "year" as const, nextMonth: "2026-12" };
    expect(yearlyPace(row, today)).toMatchObject({ monthly: 200, catchUp: true });
    expect(yearlyPace(row, today, 450)).toMatchObject({ monthly: 50, catchUp: false });
    expect(yearlyPace(row, today, 300)).toMatchObject({ monthly: 100, catchUp: true });
  });
});
