import { describe, expect, it } from "vitest";
import type { ColumnMapping } from "../../mapping-templates";
import { analyzeCSV } from "../../column-analyzer";
import { detectMapping } from "../detect-mapping";
import { readDelimited, trimTable } from "../files/table";
import type { RowFixes } from "../issues";
import { applyFixes, readRows } from "../read-rows";

/** Every name, number and amount here is invented. */
const today = "2024-12-10";
const map: ColumnMapping = { dateColumn: 0, descriptionColumn: 1, amountColumn: 2, debitColumn: null, creditColumn: null, transactionTypeColumn: null, statusColumn: null, amountSignConvention: "positive_is_income", dateFormat: null, hasHeaders: true };
const table = (...rows: string[][]) => [["Date", "Description", "Amount"], ["11/01/2024", "ACME BOOKS", "-45.20"], ...rows, ["11/30/2024", "ACME PAYROLL", "1500.00"]];
const read = (rows: string[][], mapping = map) => readRows(rows, mapping, { today });
const one = (...cells: string[]) => { const { issues, transactions } = read(table(cells)); return { issue: issues[0], count: transactions.length, extra: issues.length - 1 }; };
const lines = (list: { date: string; description: string; amount: number; transaction_type: string }[]) => list.map((row) => [row.date, row.description, row.transaction_type === "expense" ? -row.amount : row.amount]);

describe("rows it can work out", () => {
  it.each([
    ["a letter O in the date", ["11/O5/2024", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "letter"],
    ["a missing year", ["11/05", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "no year"],
    ["a missing year with a month name", ["Nov 5", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "no year"],
    ["a mistyped year", ["11/05/0024", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "year"],
    ["too many digits in the year", ["11/05/20244", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "year"],
    ["a year that hasn’t happened", ["11/05/2042", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "year"],
    ["last year between two rows from this year", ["11/05/2021", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "year"],
    ["Excel’s number for a date", ["45601", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "Excel"],
    ["a computer timestamp", ["1730808000", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "computer time"],
    ["a date with no separators", ["11052024", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "separators"],
    ["words around the date", ["Posted 11/05/2024 late", "CORNER CAFE", "-4.00"], "2024-11-05", 4, "picked the date"],
    ["a letter O in the amount", ["11/05/2024", "CORNER CAFE", "-1O.99"], "2024-11-05", 10.99, "1O.99"],
    ["a doubled decimal point", ["11/05/2024", "CORNER CAFE", "-12..34"], "2024-11-05", 12.34, "12..34"],
    ["scientific notation", ["11/05/2024", "CORNER CAFE", "-1.2E+03"], "2024-11-05", 1200, "1.2E+03"],
  ])("%s", (_, cells, date, amount, message) => {
    const { issue, count, extra } = one(...cells);
    expect(issue).toMatchObject({ kind: "check", include: true, entry: { date, amount, direction: "out", description: "CORNER CAFE" } });
    expect(issue.message).toContain(message);
    expect(issue.original).toContain(cells[0]);
    expect([count, extra]).toEqual([3, 0]);
  });
  it("carries the date down when the bank prints it once a day, without a note for every row", () => {
    const { transactions, issues } = read(table(["", "CORNER CAFE", "-4.00"], ["11/02/2024", "ACME SHOES", "-80.00"], ["", "CITY BUS", "-2.00"], ["", "CORNER CAFE", "-5.00"], ["", "Total", "-91.00"]));
    expect(lines(transactions).map(([date]) => date)).toEqual(["2024-11-01", "2024-11-01", "2024-11-02", "2024-11-02", "2024-11-02", "2024-11-30"]);
    expect(issues.map((issue) => [issue.kind, issue.message])).toEqual([["left", "A balance or total, not a transaction"]]);
  });
  it("reads a whole file without years, without a note for every row", () => {
    const rows = [["Date", "Description", "Amount"], ["12/28", "ACME BOOKS", "-1.00"], ["12/30", "CORNER CAFE", "-2.00"], ["01/02", "CITY BUS", "-3.00"], ["01/04", "ACME SHOES", "-4.00"]];
    const { transactions, issues } = readRows(rows, map, { today: "2025-01-10" });
    expect(transactions.map((row) => row.date)).toEqual(["2024-12-28", "2024-12-30", "2025-01-02", "2025-01-04"]);
    expect(issues).toEqual([]);
  });
});

describe("a running balance fills gaps and shows what’s missing", () => {
  const rows = (change: (rows: string[][]) => void) => {
    const list = [["Date", "Description", "Amount", "Balance"], ["11/01/2024", "ACME BOOKS", "-45.20", "954.80"], ["11/02/2024", "CORNER CAFE", "-4.80", "950.00"], ["11/03/2024", "ACME PAYROLL", "1500.00", "2450.00"], ["11/04/2024", "CITY ELECTRIC", "-100.00", "2350.00"], ["11/05/2024", "ACME SHOES", "-50.00", "2300.00"], ["11/06/2024", "CITY BUS", "-2.00", "2298.00"], ["11/07/2024", "CORNER CAFE", "-3.00", "2295.00"]];
    change(list);
    return list;
  };
  it.each([["#####", "couldn’t read"], ["", "was blank"]])("works out an amount shown as “%s”", (text, message) => {
    for (const newestFirst of [false, true]) {
      const list = rows((all) => { all[4][2] = text; });
      const { transactions, issues } = read(newestFirst ? [list[0], ...list.slice(1).reverse()] : list);
      expect(issues).toMatchObject([{ kind: "check", entry: { amount: 100, direction: "out", description: "CITY ELECTRIC" } }]);
      expect(issues[0].message).toContain(message);
      expect(transactions).toHaveLength(7);
    }
  });
  it("warns when a row is missing from the file", () => {
    const { warnings, issues, transactions } = read(rows((all) => { all.splice(4, 1); }));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("ACME SHOES");
    expect(warnings[0]).toContain("Nov 5, 2024");
    expect([issues.length, transactions.length]).toEqual([0, 6]);
  });
  it("keeps one of two rows that also share a balance", () => {
    const { transactions, issues } = read(rows((all) => { all.splice(3, 0, [...all[2]]); }));
    expect(transactions).toHaveLength(7);
    expect(issues).toMatchObject([{ kind: "check", include: false }]);
  });
  it("has nothing to say about a clean file", () => expect(read(rows(() => {}))).toMatchObject({ issues: [], warnings: [] }));
});

describe("rows a person has to fix", () => {
  it.each([
    ["an impossible date", ["02/30/2024", "CORNER CAFE", "-4.00"], "isn’t a date", { date: "2024-11-01", amount: 4 }],
    ["words instead of a date", ["sometime", "CORNER CAFE", "-4.00"], "isn’t a date", { date: "2024-11-01", amount: 4 }],
    ["one missing date", ["", "CORNER CAFE", "-4.00"], "no date", { date: "2024-11-01", amount: 4 }],
    ["no amount", ["11/05/2024", "CORNER CAFE", ""], "no amount", { date: "2024-11-05", amount: null }],
    ["Excel’s ####", ["11/05/2024", "CORNER CAFE", "######"], "too narrow", { date: "2024-11-05", amount: null }],
    ["words instead of an amount", ["11/05/2024", "CORNER CAFE", "see receipt"], "see receipt", { date: "2024-11-05", amount: null }],
    ["an account number as the amount", ["11/05/2024", "CORNER CAFE", "4400123412341234"], "unusually large", { date: "2024-11-05", amount: 4400123412341234 }],
  ])("%s", (_, cells, message, entry) => {
    const { issue, count, extra } = one(...cells);
    expect(issue).toMatchObject({ kind: "fix", include: false, entry });
    expect(issue.message).toContain(message);
    expect([count, extra]).toEqual([2, 0]);
  });
});

describe("rows left out on purpose, with a reason", () => {
  it.each([
    [["", "Total debits", "-45.20"], "balance or total"], [["11/01/2024", "Beginning balance as of 11/01/2024", "900.00"], "balance or total"],
    [["", "Members save more. Ask us how.", ""], "No date or amount"], [["11/05/2024", "CARD CHECK", "0.00"], "zero"], [["11/05/2024", "CARD CHECK", " - "], "zero"],
    [["Pending", "CORNER CAFE", "-4.00"], "Still pending"], [["Date", "Description", "Amount"], "Repeated column names"],
  ])("%j", (cells, message) => {
    const { issue, count } = one(...cells);
    expect(issue).toMatchObject({ kind: "left", include: false, entry: null });
    expect(issue.message).toContain(message);
    expect(count).toBe(2);
  });
  it("keeps a store called Total Wine and a balance transfer", () => {
    expect(read(table(["11/05/2024", "TOTAL WINE 12", "-30.00"], ["11/06/2024", "BALANCE TRANSFER FEE", "-5.00"]))).toMatchObject({ transactions: { length: 4 }, issues: [] });
  });
  it("accounts for every row in the file", () => {
    const rows = table(["", "Total", "5"], ["11/O5/2024", "A SHOP", "-1.00"], ["02/30/2024", "B SHOP", "-1.00"], ["11/09/2024", "C SHOP", "-1.00"], ["", "", ""]);
    const { transactions, issues } = read(rows);
    expect(transactions.length + issues.filter((issue) => !issue.include).length).toBe(rows.length - 2);
  });
});

describe("saving a person’s corrections", () => {
  const broken = () => table(["02/30/2024", "CORNER CAFE", "-4.00"], ["11/05/2024", "ACME SHOES", "######"], ["11/O6/2024", "CITY BUS", "-2.00"], ["11/07/2099", "CLUB DUES", "-9.00"], ["11/01/2024", "ACME BOOKS", "-45.20"]);
  const apply = (mapping: ColumnMapping, rows: string[][], change: (issues: ReturnType<typeof readRows>["issues"]) => RowFixes) => {
    const before = readRows(rows, mapping, { today }), saved = applyFixes(rows, mapping, before.issues, change(before.issues));
    return { before, saved, after: readRows(saved.data, mapping, { today, accepted: saved.accepted }) };
  };
  it("adds fixed rows, drops ones turned off, and never asks about them again", () => {
    const { before, saved, after } = apply(map, broken(), (issues) => Object.fromEntries(issues.map((issue) => [issue.id, {
      include: !issue.original.includes("CITY BUS"), entry: { ...issue.entry!, amount: issue.entry!.amount ?? 80, ...(issue.original.includes("CORNER") ? { date: "2024-11-03", description: "Coffee" } : {}) },
    }])));
    expect(before.transactions).toHaveLength(5);
    expect(lines(after.transactions)).toEqual([["2024-11-01", "ACME BOOKS", -45.2], ["2024-11-03", "Coffee", -4], ["2024-11-05", "ACME SHOES", -80], ["2024-11-07", "CLUB DUES", -9], ["2024-11-01", "ACME BOOKS", -45.2], ["2024-11-30", "ACME PAYROLL", 1500]]);
    expect(after.issues.filter((issue) => issue.kind === "fix")).toEqual([]);
    expect(new Set(after.transactions.map((row) => row.hash)).size).toBe(6);
    expect(saved.data).toHaveLength(broken().length - 1);
  });
  it("gives the same IDs when the same file is fixed the same way again", () => {
    const fix = (issues: ReturnType<typeof readRows>["issues"]): RowFixes => Object.fromEntries(issues.filter((issue) => issue.entry).map((issue) => [issue.id, { include: true, entry: { ...issue.entry!, amount: issue.entry!.amount ?? 80 } }]));
    expect(apply(map, broken(), fix).after.transactions.map((row) => row.hash)).toEqual(apply(map, broken(), fix).after.transactions.map((row) => row.hash));
  });
  it("changes nothing about rows nobody touched", () => {
    const { before, after } = apply(map, broken(), () => ({}));
    expect(after.transactions.map((row) => row.hash)).toEqual(before.transactions.map((row) => row.hash));
  });
  it.each([
    ["separate columns", { ...map, amountColumn: null, debitColumn: 2, creditColumn: 3, amountSignConvention: "separate_debit_credit" }, [["Date", "Description", "Debit", "Credit"], ["11/01/2024", "ACME BOOKS", "45.20", ""], ["11/02/2024", "CORNER CAFE", "?", ""], ["11/03/2024", "ACME PAYROLL", "", "1500.00"]]],
    ["separate columns with minus signs", { ...map, amountColumn: null, debitColumn: 2, creditColumn: 3, amountSignConvention: "separate_debit_credit" }, [["Date", "Description", "Debit", "Credit"], ["11/01/2024", "ACME BOOKS", "-45.20", ""], ["11/02/2024", "CORNER CAFE", "?", ""], ["11/03/2024", "ACME PAYROLL", "", "1500.00"]]],
    ["a type column", { ...map, transactionTypeColumn: 3, amountSignConvention: "separate_column" }, [["Date", "Description", "Amount", "Type"], ["11/01/2024", "ACME BOOKS", "45.20", "Debit"], ["11/02/2024", "CORNER CAFE", "?", "Debit"], ["11/03/2024", "ACME PAYROLL", "1500.00", "Credit"]]],
    ["positive spending", { ...map, amountSignConvention: "positive_is_expense" }, [["Date", "Description", "Amount"], ["11/01/2024", "ACME BOOKS", "45.20"], ["11/02/2024", "CORNER CAFE", "?"], ["11/03/2024", "ACME PAYROLL", "-1500.00"]]],
    ["decimal commas", { ...map, amountSignConvention: "positive_is_expense" }, [["Date", "Description", "Amount"], ["11/01/2024", "ACME BOOKS", "45,20"], ["11/02/2024", "CORNER CAFE", "?"], ["11/03/2024", "ACME PAYROLL", "-1.500,00"]]],
  ] as [string, ColumnMapping, string[][]][])("writes the amount the way the file does: %s", (_, mapping, rows) => {
    for (const direction of ["out", "in"] as const) {
      const { after } = apply(mapping, rows, (issues) => ({ [issues[0].id]: { include: true, entry: { ...issues[0].entry!, amount: 1234.5, direction } } }));
      expect(lines(after.transactions)).toEqual([["2024-11-01", "ACME BOOKS", -45.2], ["2024-11-02", "CORNER CAFE", direction === "in" ? 1234.5 : -1234.5], ["2024-11-03", "ACME PAYROLL", 1500]]);
    }
  });
});

it("reads a messy file from start to finish", () => {
  const text = `Made Up Bank\nChecking ...4321\n\nDate,Description,Amount\n11/01/2024,ACME BOOKS,-45.20\n11/02/2024,"JOE'S, INC",-12.00\n11/03/2024,"SMITH "BIG" SHOES,-80.00\nll/04/2024,CITY BUS,-2.00\n11/05/2024,CITY ELECTRIC,-1O0.00\n11/06/2024,JOE'S TIRES, INC,-60.00\n,,\nPending,CORNER CAFE,-4.00\n11/07/2024,ACME PAYROLL,1500.00\nTotal,,1200.80\nThank you for banking with us,,`;
  const rows = trimTable(readDelimited(text)), { mapping } = detectMapping(rows, analyzeCSV(rows), "bank"), { transactions, issues } = readRows(rows, mapping, { today });
  expect(lines(transactions).map((row) => row[2])).toEqual([-45.2, -12, -80, -2, -100, -60, 1500]);
  expect(issues.map((issue) => issue.kind)).toEqual(["check", "check", "left", "left", "left"]);
});
