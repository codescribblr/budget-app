import { describe, expect, it } from "vitest";
import { askColumns, columnProblem } from "../columns";
import { readOldBudget } from "../read";
import { openOldBudget } from "../tables";
import { csv, file, household, us } from "./fixtures";

const rows = household(), spent = (list: { direction: string; kind: string; amount: number }[]) => Math.round(list.filter((row) => row.kind === "spend").reduce((sum, row) => sum + (row.direction === "out" ? row.amount : -row.amount), 0) * 100);
const truth = Math.round(rows.filter((row) => row.group !== "Inflow").reduce((sum, row) => sum - row.amount, 0) * 100), pocket = (row: { group: string; category: string }) => row.group === "Inflow" ? "Income" : row.category;
const strange = () => file("mystery.csv", csv([["Posted", "Shop", "Pocket", "Dollars", "Left", "Remark"], ...rows.map((row, index) => [us(row.date), row.payee, pocket(row), (-row.amount).toFixed(2), (5000 - index).toFixed(2), ""])]));

describe("a file from an app we do not know", () => {
  it("guesses the columns from what is in them, then reads every row", async () => {
    expect(await openOldBudget([strange()])).toBeNull();
    const question = (await askColumns([strange()]))!;
    expect(question.guess).toMatchObject({ headless: false, date: 0, payee: 1, category: 2, amount: 3, moneyIn: -1 });
    expect(question.samples[1]).toBe(rows[0].payee);
    const budget = readOldBudget((await openOldBudget([strange()], question.guess))!);
    expect(budget.transactions).toHaveLength(rows.length);
    expect(spent(budget.transactions)).toBe(truth);
  });
  it("reads a file with no column names", async () => {
    const make = () => file("list.csv", csv(rows.map((row) => [us(row.date), row.payee, pocket(row), row.amount.toFixed(2)]))), question = (await askColumns([make()]))!;
    expect(question.guess).toMatchObject({ headless: true, header: ["Column 1", "Column 2", "Column 3", "Column 4"], date: 0, payee: 1, category: 2, amount: 3 });
    const budget = readOldBudget((await openOldBudget([make()], question.guess))!);
    expect([budget.transactions.length, spent(budget.transactions)]).toEqual([rows.length, truth]);
  });
  it("takes separate columns for money out and money in", async () => {
    const make = () => file("two.csv", csv([["Posted", "Shop", "Pocket", "Paid", "Got"], ...rows.map((row) => [us(row.date), row.payee, pocket(row), row.amount < 0 ? (-row.amount).toFixed(2) : "", row.amount > 0 ? row.amount.toFixed(2) : ""])])), question = (await askColumns([make()]))!;
    const budget = readOldBudget((await openOldBudget([make()], { ...question.guess, amount: 3, moneyIn: 4 }))!);
    expect([budget.transactions.length, spent(budget.transactions)]).toEqual([rows.length, truth]);
  });
  it("reads a list of planned amounts when there are no dates", async () => {
    const make = () => file("plan.csv", csv([["Pocket", "Per month"], ["Rent", "1450"], ["Food", "500"]])), question = (await askColumns([make()]))!;
    expect(question.guess).toMatchObject({ date: -1, category: 0, amount: 1 });
    expect(readOldBudget((await openOldBudget([make()], question.guess))!).plan.map((line) => line.planned)).toEqual([1450, 500]);
  });
  it("asks about nothing when there is no table, and never lets two answers share a column", async () => {
    expect(await askColumns([file("a.txt", "hello there\nnothing here\n")])).toBeNull();
    const { guess } = (await askColumns([strange()]))!;
    expect(columnProblem(guess)).toBeNull();
    expect(columnProblem({ ...guess, category: guess.payee })).toContain("same column");
    expect(columnProblem({ ...guess, category: -1 })).toContain("categories");
  });
});
it("shows a damaged row the way the file has it", async () => {
  const budget = readOldBudget((await openOldBudget([file("history.csv", csv([["Date", "Envelope", "Account", "Name", "Notes", "Amount", "Status", "Details"], ["09/02/2026", "Groceries", "Checking", "Market", "", "-9.00", "", ""], ["09/03/2026", "Groceries", "Checking", "Market", "", "abc", "CLR", ""]]))]))!);
  expect(budget.issues.map((issue) => issue.original)).toEqual(["09/03/2026 · Groceries · Checking · Market · abc · CLR"]);
});
