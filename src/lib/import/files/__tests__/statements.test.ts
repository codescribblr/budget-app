// @vitest-environment node
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parsePDFFile } from "../../../pdf-parser";
import { linesFromText, readStatementLines } from "../pdf-lines";

/** The layouts follow what large US banks print. Every name, number and amount is invented. */
const pdf = async (name: string) => parsePDFFile(new File([new Uint8Array(await readFile(new URL(`./fixtures/statements/${name}.pdf`, import.meta.url)))], `${name}.pdf`));
const short = (list: { date: string; description: string; amount: number; transaction_type: string }[]) => list.map((row) => [row.date, row.description, row.transaction_type === "expense" ? -row.amount : row.amount]);

describe("PDF statements", () => {
  it("reads sections, checks and later pages, and skips summaries", async () => {
    const result = await pdf("sections");
    expect(result).toMatchObject({ success: true, balanced: true, account: { last4: "4321", kind: "bank", balance: { amount: 2286.03, date: "2024-11-30" }, issues: [], warnings: [] } });
    expect(short(result.transactions)).toEqual([
      ["2024-11-15", "ACME PAYROLL DES:DIRECT DEP ID:555 INDN:SAMPLE PERSON CO ID:0000 PPD", 1500], ["2024-11-29", "Interest Earned", 1.23],
      ["2024-11-02", "TOTAL WINE 12 SPRINGFIELD OH", -30.2], ["2024-11-04", "POSTMATES ORDER 5512", -20], ["2024-11-20", "Description of the Year Bookshop", -75], ["2024-11-05", "CHECK 1041", -50], ["2024-11-08", "CHECK 1042", -40],
    ]);
  });
  it("puts dates without a year in the right year, and does not import the running balance", async () => {
    const result = await pdf("running");
    expect(result.balanced).toBe(true);
    expect(short(result.transactions).map(([date, , amount]) => [date, amount])).toEqual([["2024-12-13", -10], ["2024-12-30", -100], ["2025-01-02", 900], ["2025-01-09", -50]]);
  });
  it("reads separate deposit and withdrawal columns with wrapped descriptions", async () => {
    const result = await pdf("columns");
    expect(result.balanced).toBe(true);
    expect(short(result.transactions)).toEqual([["2024-11-01", "Purchase authorized on 10/31 Corner Cafe Springfield OH S000 Card 1111", -12.5], ["2024-11-01", "Online Transfer to Savings Ref #Ib0Abc", -100], ["2024-11-15", "Acme Corp Payroll 241115 555 Sample Person", 1000], ["2024-11-20", "CHECK 1043", -1000], ["2024-11-25", "Acme Shoes 12", -25]]);
  });
  it.each([["card", "9876", [400, 20, -8.5, -124.98, -2.99]], ["months", "2468", [50, -27, -50]]])("reads a credit card: %s", async (name, last4, amounts) => {
    const result = await pdf(name);
    expect(result).toMatchObject({ balanced: true, account: { kind: "card", last4 } });
    expect(short(result.transactions).map((row) => row[2])).toEqual(amounts);
  });
  it("shows a row it can’t read, and says the totals are off", async () => {
    const { transactions, account, balanced } = await pdf("gap");
    expect([transactions.length, balanced]).toEqual([2, false]);
    expect(account?.issues).toMatchObject([{ kind: "fix", entry: { date: "2024-11-12", amount: null } }]);
    expect(account?.warnings[0]).toContain("off by $10.00");
  });
  it.each([["scanned", "scanned", "picture"], ["locked", "locked", "password"], ["cut", "damaged", "partly downloaded"]])("explains a %s file", async (name, problem, text) => {
    const result = await pdf(name);
    expect(result).toMatchObject({ success: false, problem, transactions: [] });
    expect(result.error).toContain(text);
  });
  it("marks amounts whose direction the statement never states", () => {
    const { records } = readStatementLines(linesFromText("Statement of account\n11/01/2024   ACME BOOKS    45.20\n11/02/2024   ACME PAYROLL    900.00"), "2024-12-01");
    expect(records.map((record) => [record.amount, !!record.doubt])).toEqual([[-45.2, true], [900, false]]);
  });
});
