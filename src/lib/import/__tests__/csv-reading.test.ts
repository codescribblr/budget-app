import { afterEach, describe, expect, it, vi } from "vitest";
import { analyzeCSV } from "../../column-analyzer";
import { parseCSVFile, readCSVRows } from "../../csv-parser";
import { parseCSVWithMapping } from "../../csv-parser-helpers";
import { detectMapping, mappingIsSure } from "../detect-mapping";
import { readRows } from "../read-rows";

const file = (text: string | Uint8Array, name = "made-up.csv") => new File([text as BlobPart], name);
const read = async (text: string, target: { targetAccountId?: number; targetCreditCardId?: number } = {}) =>
  (await parseCSVFile(file(text), { skipTemplate: true, ...target })).transactions.map((row) => [row.date, row.description, row.transaction_type === "expense" ? -row.amount : row.amount]);
const sure = async (text: string, kind: "bank" | "card" | null = null) => {
  const rows = await readCSVRows(file(text)), analysis = analyzeCSV(rows);
  return mappingIsSure(analysis, detectMapping(rows, analysis, kind));
};
afterEach(() => vi.unstubAllGlobals());

describe("money direction", () => {
  const checking = "Date,Description,Amount\n11/01/2024,GROCERY STORE,-45.20\n11/02/2024,PAYROLL DEPOSIT,1500.00\n11/03/2024,CORNER CAFE,-12.00\n11/04/2024,CITY ELECTRIC,-80.00";
  it("reads negative amounts in a checking file as spending", async () => {
    const expected = [["2024-11-01", "GROCERY STORE", -45.2], ["2024-11-02", "PAYROLL DEPOSIT", 1500], ["2024-11-03", "CORNER CAFE", -12], ["2024-11-04", "CITY ELECTRIC", -80]];
    expect(await read(checking)).toEqual(expected);
    expect(await read(checking, { targetAccountId: 1 })).toEqual(expected);
    expect(await sure(checking)).toBe(true);
  });
  it("does not need most rows to be spending", async () => {
    expect(await read("Date,Description,Amount\n11/01/2024,PAYROLL,900.00\n11/08/2024,PAYROLL,900.00\n11/09/2024,ACME LANDLORD,-1200.00\n11/10/2024,CORNER CAFE,-9.50"))
      .toEqual([["2024-11-01", "PAYROLL", 900], ["2024-11-08", "PAYROLL", 900], ["2024-11-09", "ACME LANDLORD", -1200], ["2024-11-10", "CORNER CAFE", -9.5]]);
  });
  it("keeps card files that write purchases as positive", async () => {
    const card = "Date,Description,Amount\n11/01/2024,ACME BOOKS,45.20\n11/02/2024,ONLINE PAYMENT THANK YOU,-300.00\n11/03/2024,CORNER CAFE,12.00\n11/05/2024,ACME SHOES,80.00";
    const expected = [["2024-11-01", "ACME BOOKS", -45.2], ["2024-11-02", "ONLINE PAYMENT THANK YOU", 300], ["2024-11-03", "CORNER CAFE", -12], ["2024-11-05", "ACME SHOES", -80]];
    expect(await read(card)).toEqual(expected);
    expect(await read(card, { targetCreditCardId: 1 })).toEqual(expected);
  });
  it("keeps card files that write purchases as negative", async () => {
    expect(await read("Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n11/01/2024,11/02/2024,ACME BOOKS,Shopping,Sale,-45.20,\n11/03/2024,11/03/2024,Payment Thank You,,Payment,300.00,\n11/04/2024,11/05/2024,ACME BOOKS,Shopping,Return,10.00,", { targetCreditCardId: 1 }))
      .toEqual([["2024-11-02", "ACME BOOKS", -45.2], ["2024-11-03", "Payment Thank You", 300], ["2024-11-05", "ACME BOOKS", 10]]);
  });
  it("uses the type column when amounts are unsigned", async () => {
    expect(await read("Date,Description,Original Description,Amount,Transaction Type,Category,Account Name\n11/01/2024,Acme Books,ACME BOOKS 12,45.20,debit,Shopping,Checking\n11/02/2024,Acme Payroll,ACME PAYROLL,1500.00,credit,Paycheck,Checking\n11/03/2024,Cafe,CORNER CAFE,12.00,debit,Dining,Checking"))
      .toEqual([["2024-11-01", "Acme Books", -45.2], ["2024-11-02", "Acme Payroll", 1500], ["2024-11-03", "Cafe", -12]]);
  });
  it("reads bank type codes such as ACH_DEBIT", async () => {
    expect(await read("Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #\nDEBIT,11/03/2024,CORNER CAFE,-12.00,DEBIT_CARD,1442.80,\nCREDIT,11/02/2024,ACME PAYROLL,1500.00,ACH_CREDIT,1454.80,\nDEBIT,11/01/2024,ACME BOOKS,-45.20,ACH_DEBIT,-45.20,"))
      .toEqual([["2024-11-03", "CORNER CAFE", -12], ["2024-11-02", "ACME PAYROLL", 1500], ["2024-11-01", "ACME BOOKS", -45.2]]);
  });
  it("lets a running balance settle an unusual file", async () => {
    // Only deposits stand out by wording-free names, and most rows are money in.
    expect(await read("Date,Description,Amount,Balance\n11/01/2024,ALPHA,100.00,1100.00\n11/02/2024,BRAVO,50.00,1150.00\n11/03/2024,CHARLIE,-20.00,1130.00\n11/04/2024,DELTA,70.00,1200.00"))
      .toEqual([["2024-11-01", "ALPHA", 100], ["2024-11-02", "BRAVO", 50], ["2024-11-03", "CHARLIE", -20], ["2024-11-04", "DELTA", 70]]);
  });
  it("reads CR and DR written beside the amount", async () => {
    expect(await read("Date,Description,Amount\n11/01/2024,ALPHA,45.20 DR\n11/02/2024,BRAVO,1500.00 CR\n11/03/2024,CHARLIE,12.00 DR")).toEqual([["2024-11-01", "ALPHA", -45.2], ["2024-11-02", "BRAVO", 1500], ["2024-11-03", "CHARLIE", -12]]);
  });
  it("asks when the file does not say which way money went", async () => {
    expect(await sure("Date,Description,Amount\n11/01/2024,ALPHA,45.20\n11/02/2024,BRAVO,-30.00")).toBe(false);
    expect(await sure("Date,Description,Amount\n11/01/2024,ALPHA,45.20\n11/02/2024,BRAVO,30.00\n11/03/2024,CHARLIE,30.00", "bank")).toBe(false);
  });
});

describe("table layouts", () => {
  it("reads separate debit and credit columns, including negative ones", async () => {
    expect(await read("Status,Date,Description,Debit,Credit\nCleared,11/01/2024,ACME BOOKS,45.20,\nCleared,11/02/2024,ONLINE PAYMENT,,-300.00\nCleared,11/03/2024,CORNER CAFE,12.00,"))
      .toEqual([["2024-11-01", "ACME BOOKS", -45.2], ["2024-11-02", "ONLINE PAYMENT", 300], ["2024-11-03", "CORNER CAFE", -12]]);
    expect(await read("Date,Description,Withdrawals,Deposits\n11/01/2024,ACME BOOKS,-45.20,\n11/02/2024,ACME PAYROLL,,1500.00\n11/03/2024,CORNER CAFE,-12.00,"))
      .toEqual([["2024-11-01", "ACME BOOKS", -45.2], ["2024-11-02", "ACME PAYROLL", 1500], ["2024-11-03", "CORNER CAFE", -12]]);
  });
  it("treats a reversed charge in a debit column as money back", async () => {
    expect(await read("Date,Description,Debit,Credit\n11/01/2024,ACME BOOKS,45.20,\n11/02/2024,ACME BOOKS,-45.20,\n11/03/2024,CORNER CAFE,12.00,")).toEqual([["2024-11-01", "ACME BOOKS", -45.2], ["2024-11-02", "ACME BOOKS", 45.2], ["2024-11-03", "CORNER CAFE", -12]]);
  });
  it("imports debit and credit files without asking for a mapping", async () => {
    expect(await sure("Date,Description,Debit,Credit\n11/01/2024,ACME BOOKS,45.20,\n11/02/2024,ACME PAYROLL,,1500.00\n11/03/2024,CORNER CAFE,12.00,")).toBe(true);
  });
  it("reads an export from another budgeting app", async () => {
    expect(await read('"Account","Flag","Date","Payee","Category Group/Category","Category Group","Category","Memo","Outflow","Inflow","Cleared"\n"Checking","","11/01/2024","Acme Books","Fun: Books","Fun","Books","","$45.20","$0.00","Cleared"\n"Checking","","11/02/2024","Acme Payroll","Inflow: Ready to Assign","Inflow","Ready to Assign","bonus","$0.00","$1500.00","Cleared"\n"Checking","","11/03/2024","Cafe","Food: Dining","Food","Dining","","$12.00","$0.00","Uncleared"'))
      .toEqual([["2024-11-01", "Acme Books", -45.2], ["2024-11-02", "Acme Payroll", 1500], ["2024-11-03", "Cafe", -12]]);
  });
  it("skips account details and opening balances above the table", async () => {
    const text = 'Description,,Summary Amt.\nBeginning balance as of 11/01/2024,,"1,000.00"\nTotal credits,,"1,500.00"\n\nDate,Description,Amount,Running Bal.\n11/01/2024,Beginning balance as of 11/01/2024,,"1,000.00"\n11/02/2024,ACME BOOKS,"-45.20","954.80"\n11/03/2024,ACME PAYROLL,"1,500.00","2,454.80"\n11/04/2024,CORNER CAFE,"-12.00","2,442.80"';
    expect(await read(text)).toEqual([["2024-11-02", "ACME BOOKS", -45.2], ["2024-11-03", "ACME PAYROLL", 1500], ["2024-11-04", "CORNER CAFE", -12]]);
    expect((await readCSVRows(file(text)))[0]).toEqual(["Date", "Description", "Amount", "Running Bal."]);
  });
  it("reads a QuickBooks Online report with its title and total lines", async () => {
    expect(await read('Made Up Company,,,,,,\nTransaction List by Date,,,,,,\n"November 1-30, 2024",,,,,,\n,,,,,,\nDate,Transaction Type,Num,Name,Memo/Description,Account,Amount\n11/01/2024,Expense,,Acme Books,Paper,Checking,-45.20\n11/02/2024,Deposit,,Acme Customer,,Checking,"1,500.00"\n11/03/2024,Check,1042,Corner Cafe,Lunch,Checking,-12.00\n,,,,,,\n"Friday, Dec 6, 2024 09:12 AM GMT-5",,,,,,'))
      .toEqual([["2024-11-01", "Acme Books", -45.2], ["2024-11-02", "Acme Customer", 1500], ["2024-11-03", "Corner Cafe", -12]]);
  });
  it("never imports the balance as the amount when there are no headings", async () => {
    expect(await read("11/01/2024,ACME BOOKS,-45.20,954.80\n11/02/2024,ACME PAYROLL,1500.00,2454.80\n11/03/2024,CORNER CAFE,-12.00,2442.80")).toEqual([["2024-11-01", "ACME BOOKS", -45.2], ["2024-11-02", "ACME PAYROLL", 1500], ["2024-11-03", "CORNER CAFE", -12]]);
  });
  it("reads a file with no headings and a filler column", async () => {
    expect(await read('"11/01/2024","-45.20","*","","ACME BOOKS"\n"11/02/2024","1500.00","*","","ACME PAYROLL"\n"11/03/2024","-12.00","*","","CORNER CAFE"')).toEqual([["2024-11-01", "ACME BOOKS", -45.2], ["2024-11-02", "ACME PAYROLL", 1500], ["2024-11-03", "CORNER CAFE", -12]]);
  });
  it("reads payment app exports with spaced signs and times", async () => {
    expect(await read("Account Statement - (@made-up),,,,,,\nAccount Activity,,,,,,\n,ID,Datetime,Type,Status,Note,Amount (total)\n,,,,,,\n,34012,2024-11-01T18:22:10,Payment,Complete,Pizza,- $12.00\n,34013,2024-11-02T09:00:00,Payment,Complete,Rent share,+ $600.00\n,34014,2024-11-03T09:00:00,Payment,Complete,Tickets,- $30.00"))
      .toEqual([["2024-11-01", "Pizza", -12], ["2024-11-02", "Rent share", 600], ["2024-11-03", "Tickets", -30]]);
  });
  it.each([["semicolons", ";"], ["tabs", "\t"], ["pipes", "|"]])("reads %s and comma decimals", async (_, mark) => {
    expect(await read([["Datum", "Description", "Amount"], ["25.11.2024", "ACME BOOKS", "-1.045,20"], ["26.11.2024", "ACME PAYROLL", "1.500,00"], ["03.12.2024", "CORNER CAFE", "-12,00"]].map((row) => row.join(mark)).join("\n")))
      .toEqual([["2024-11-25", "ACME BOOKS", -1045.2], ["2024-11-26", "ACME PAYROLL", 1500], ["2024-12-03", "CORNER CAFE", -12]]);
  });
  it("reads day-first dates when the file proves it", async () => {
    expect(await read("Date,Description,Amount\n03/11/2024,ACME BOOKS,-45.20\n25/11/2024,CORNER CAFE,-12.00\n26/11/2024,ACME PAYROLL,1500.00")).toEqual([["2024-11-03", "ACME BOOKS", -45.2], ["2024-11-25", "CORNER CAFE", -12], ["2024-11-26", "ACME PAYROLL", 1500]]);
  });
  it("copes with a stray quote and an unquoted comma", async () => {
    expect(await read('Date,Description,Amount\n11/01/2024,"6 INCH PIPE,-45.20\n11/02/2024,JOE\'S, INC,-12.00\n11/03/2024,ACME PAYROLL,1500.00')).toEqual([["2024-11-01", '"6 INCH PIPE', -45.2], ["2024-11-02", "JOE'S, INC", -12], ["2024-11-03", "ACME PAYROLL", 1500]]);
  });
  it("does not mistake check numbers for amounts", async () => {
    expect(await read("Date,Check,Payee,Amount\n11/01/2024,1041,ACME BOOKS,-45.20\n11/02/2024,1042,CORNER CAFE,-12.00\n11/03/2024,1043,ACME SHOES,-80.00")).toEqual([["2024-11-01", "ACME BOOKS", -45.2], ["2024-11-02", "CORNER CAFE", -12], ["2024-11-03", "ACME SHOES", -80]]);
  });
});

describe("rows that need care", () => {
  const map = { dateColumn: 0, descriptionColumn: 1, amountColumn: 2, debitColumn: null, creditColumn: null, transactionTypeColumn: null, statusColumn: null, amountSignConvention: "positive_is_income" as const, dateFormat: null, hasHeaders: true };
  it("keeps two identical purchases and gives each its own stable ID", async () => {
    const rows = [["Date", "Description", "Amount"], ["11/01/2024", "TRAIN FARE", "-2.75"], ["11/01/2024", "TRAIN FARE", "-2.75"], ["11/02/2024", "TRAIN FARE", "-2.75"]];
    const first = await parseCSVWithMapping(rows, map, "a.csv"), again = await parseCSVWithMapping(rows, map, "a.csv");
    expect(first).toHaveLength(3);
    expect(new Set(first.map((row) => row.hash)).size).toBe(3);
    expect(again.map((row) => row.hash)).toEqual(first.map((row) => row.hash));
  });
  it("leaves out totals and pending rows, and says why", async () => {
    const rows = [["Date", "Description", "Amount", "Status"], ["11/01/2024", "ACME BOOKS", "-45.20", "Posted"], ["11/02/2024", "CORNER CAFE", "-12.00", "Pending"], ["Total", "", "-57.20", ""]];
    const { transactions, issues } = readRows(rows, map);
    expect(transactions).toHaveLength(1);
    expect(issues.map((issue) => issue.message)).toEqual(["Still pending at your bank", "A balance or total, not a transaction"]);
  });
  it("keeps a dated amount that has no description", async () => {
    const rows = [["Date", "Description", "Amount", "Kind"], ["11/01/2024", "", "-45.20", "Check paid"], ["11/02/2024", "", "-12.00", ""]];
    expect((await parseCSVWithMapping(rows, map, "a.csv")).map((row) => row.description)).toEqual(["Check paid", "No description"]);
  });
  it("follows a chosen mapping over anything the file suggests", async () => {
    const rows = [["Date", "Description", "Amount"], ["11/01/2024", "GROCERY STORE", "-45.20"], ["11/02/2024", "PAYROLL", "1500.00"]];
    expect((await parseCSVWithMapping(rows, { ...map, amountSignConvention: "positive_is_expense" }, "a.csv")).map((row) => row.transaction_type)).toEqual(["income", "expense"]);
  });
  it("still uses a saved template before guessing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: 7, date_column: 0, description_column: 1, amount_column: 2, amount_sign_convention: "positive_is_expense", has_headers: true }))));
    const result = await parseCSVFile(file("Date,Description,Amount\n11/01/2024,GROCERY STORE,-45.20\n11/02/2024,PAYROLL,1500.00\n11/03/2024,CAFE,-4.00"), { targetAccountId: 1 });
    expect(result.templateId).toBe(7);
    expect(result.transactions.map((row) => row.transaction_type)).toEqual(["income", "expense", "income"]);
  });
  it("says so when the file is empty", async () => { await expect(parseCSVFile(file("\n\n"), { skipTemplate: true })).rejects.toThrow("empty"); });
});
