import { describe, expect, it } from "vitest";
import { findPay, mergeStatement, readStatement, type StatementLine } from "../statement";
import { emptyAnswers } from "../types";

const today = "2026-06-10";
const line = (date: string, description: string, amount: number, transaction_type: "income" | "expense" = "expense"): StatementLine => ({ date, description, amount, transaction_type });
const month: StatementLine[] = [
  line("2026-05-01", "ACME CORP DIR DEP 88213", 1420, "income"), line("2026-05-15", "ACME CORP DIR DEP 88213", 1420, "income"), line("2026-05-29", "ACME CORP DIR DEP 88213", 1420, "income"),
  line("2026-05-01", "OAKWOOD APARTMENTS RENT", 1050), line("2026-05-04", "KROGER #512 GREENVILLE SC", 88.2), line("2026-05-18", "KROGER #512 GREENVILLE SC", 101.4),
  line("2026-05-12", "DUKEENERGY BILL PAY", 121.33), line("2026-05-09", "NETFLIX.COM", 15.49), line("2026-05-20", "SPOTIFY USA", 11.99), line("2026-05-22", "SHELL OIL 5744", 41),
  line("2026-05-21", "CHASE CREDIT CRD EPAY", 200), line("2026-05-23", "ONLINE TRANSFER TO SAVINGS", 100), line("2026-05-25", "ZELLE TO DANA LEE", 300), line("2026-05-30", "PETSMART 1121", 60),
];
it("tells pay on two set days a month from pay every two weeks", () => {
  const pay = (dates: string[]) => readStatement(dates.map((date) => line(date, "ACME CORP DIR DEP", 1420, "income")), today)!.income[0].frequency;
  expect(pay(["2026-03-04", "2026-03-18", "2026-04-03", "2026-04-17", "2026-05-04", "2026-05-18"])).toBe("semi-monthly");
  expect(pay(["2026-03-06", "2026-03-20", "2026-04-02", "2026-04-17", "2026-05-01", "2026-05-15"])).toBe("bi-weekly");
});
describe("reading a statement", () => {
  const reading = readStatement(month, today)!;
  it("finds paychecks, bills with due days, and typical spending", () => {
    expect(reading.income).toEqual([{ name: "Paycheck", amount: 1420, frequency: "bi-weekly", nextDate: "2026-06-12", varies: false, sure: true }]);
    expect(reading.groups.find((group) => group.key === "rent")).toMatchObject({ amount: 1050, dueDay: 1 });
    expect(reading.groups.find((group) => group.key === "electric")).toMatchObject({ amount: 121.33, dueDay: 12 });
    expect(reading.groups.find((group) => group.key === "streaming")).toMatchObject({ amount: 28 });
    expect(reading.groups.find((group) => group.key === "groceries")!.amount).toBe(190);
  });
  it("never counts card payments or transfers as spending", () => {
    expect(reading.cards).toEqual(["Chase card"]);
    expect(reading.groups.reduce((sum, group) => sum + group.amount, 0)).toBeLessThan(1600);
  });
  it("asks about places it does not know instead of guessing", () => {
    expect(reading.unknown.map((place) => place.name)).toEqual(["Zelle To Dana Lee"]);
  });
  it("reads a file with reversed signs the same way", () => {
    const flipped = month.map((entry) => ({ ...entry, transaction_type: entry.transaction_type === "income" ? "expense" as const : "income" as const }));
    expect(readStatement(flipped, today)).toEqual(reading);
  });
  it("averages several months and treats one insurance charge as a six-month premium", () => {
    const long = [...month.map((entry) => ({ ...entry, date: entry.date.replace("-05-", "-03-") })), ...month.map((entry) => ({ ...entry, date: entry.date.replace("-05-", "-04-").replace("-31", "-30") })), ...month, line("2026-04-02", "GEICO AUTO", 612)];
    const result = readStatement(long, today)!;
    expect(result.groups.find((group) => group.key === "rent")!.amount).toBe(1050);
    expect(result.groups.find((group) => group.key === "car-insurance-yearly")).toMatchObject({ list: "yearly", amount: 612 });
    expect(result.groups.find((group) => group.key === "groceries")!.amount).toBeLessThanOrEqual(200);
  });
  it("does not average in months between two statements", () => {
    const food = (date: string) => line(date, "KROGER 12", 100);
    const near = ["2026-01-02", "2026-01-12", "2026-01-22", "2026-01-31"], far = near.map((date) => date.replace("2026-01-", "2025-08-"));
    const result = readStatement([...far, ...near].map(food), today)!;
    expect(result.days).toBe(60);
    expect(result.groups.find((group) => group.key === "groceries")!.amount).toBeGreaterThan(380);
  });
  it("uses a balance from a download only while it is current", () => {
    const reading = readStatement(month, today)!, answers = emptyAnswers();
    const add = (days: number) => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
    const current = mergeStatement(answers, reading, [], today, [{ label: "Checking ending in 4321", kind: "bank", savings: false, balance: 966.35, date: add(-1) }, { label: "Visa ending in 7755", kind: "card", savings: false, balance: 310.88, date: add(-1) }]);
    expect(current.accounts.filter((account) => account.balance === "966.35")).toMatchObject([{ name: "Checking ending in 4321", type: "checking", origin: "statement" }]);
    expect(current.cards.find((card) => card.name === "Visa ending in 7755")).toMatchObject({ owed: "310.88" });
    const old = mergeStatement(answers, reading, [], today, [{ label: "Checking ending in 4321", kind: "bank", savings: false, balance: 966.35, date: add(-30) }]);
    expect(old.accounts).toEqual(answers.accounts);
  });
  it("gives up quietly on an unusable file", () => { expect(readStatement([line("bad", "x", 1)], today)).toBeNull(); });
});
describe("using a statement", () => {
  it("fills blanks, keeps typed amounts, and infers only obvious household facts", () => {
    const reading = readStatement(month, today)!;
    const answers = { ...emptyAnswers(), bills: [{ id: "1", key: "rent", name: "Rent", amount: "999", dueDay: "5" }, { id: "2", key: "electric", name: "Electricity", amount: "", dueDay: "" }] };
    const next = mergeStatement(answers, reading, [{ ...reading.unknown[0], choice: "bills:childcare" }], today);
    expect(next.bills.find((row) => row.key === "rent")!.amount).toBe("999");
    expect(next.bills.filter((row) => row.key === "electric")).toHaveLength(1);
    expect(next.bills.find((row) => row.key === "childcare")).toMatchObject({ origin: "statement" });
    expect(next.household).toMatchObject({ home: "rent", car: true, pets: true, kids: 0 });
    expect(next.cards.map((card) => card.name)).toEqual(["Chase card"]);
    expect(mergeStatement(next, reading, [], today).cards).toHaveLength(1);
  });
});

it("keeps twice-a-month pay on its own two days", () => {
  const pay = (days: [string, string], now: string) => findPay([{ name: "Work", sure: true, lines: ["2026-03", "2026-04", "2026-05"].flatMap((month) => days.map((day) => ({ date: `${month}-${day}`, amount: 1900 }))) }], now)[0];
  expect(pay(["01", "15"], "2026-06-10")).toMatchObject({ frequency: "semi-monthly", nextDate: "2026-06-15" });
  expect(pay(["04", "18"], "2026-06-20")).toMatchObject({ frequency: "semi-monthly", nextDate: "2026-07-04" });
  // Paid on the last day, whatever that is, and early once because of a weekend.
  const last = findPay([{ name: "Work", sure: true, lines: ["2026-02-13", "2026-02-28", "2026-03-15", "2026-03-31", "2026-04-15", "2026-04-30"].map((date) => ({ date, amount: 1900 })) }], "2026-05-20")[0];
  expect(last.nextDate).toBe("2026-05-31");
});
