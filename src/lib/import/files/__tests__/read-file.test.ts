import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parseTable } from "../../../csv-parser";
import { parseCSVWithMapping } from "../../../csv-parser-helpers";
import { analyzeCSV } from "../../../column-analyzer";
import { detectMapping, mappingIsSure } from "../../detect-mapping";
import { readStatementFile } from "../index";

/** Every name, number and amount here is invented. */
const file = (text: string | Uint8Array, name: string) => new File([text as BlobPart], name);
const fixture = async (name: string) => file(new Uint8Array(await readFile(new URL(`./fixtures/${name}`, import.meta.url))), name);
const accounts = async (text: string, name = "download.txt") => { const reading = await readStatementFile(file(text, name)); if (reading.kind !== "accounts") throw new Error(`read as ${reading.kind}`); return reading.accounts; };
const short = (list: { date: string; description: string; amount: number; transaction_type: string }[]) => list.map((row) => [row.date, row.description, row.transaction_type === "expense" ? -row.amount : row.amount]);

const ofxHead = "OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nSECURITY:NONE\nENCODING:USASCII\nCHARSET:1252\nCOMPRESSION:NONE\nOLDFILEUID:NONE\nNEWFILEUID:NONE\n\n";
const entry = (type: string, date: string, amount: string, id: string, rest: string) => `<STMTTRN>\n<TRNTYPE>${type}\n<DTPOSTED>${date}\n<TRNAMT>${amount}\n<FITID>${id}\n${rest}\n</STMTTRN>\n`;
const bank = (rows: string, account = "000111224321", type = "CHECKING", balance = "1442.80") => `<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS><STMTRS><CURDEF>USD<BANKACCTFROM><BANKID>000000000<ACCTID>${account}<ACCTTYPE>${type}</BANKACCTFROM><BANKTRANLIST><DTSTART>20241101<DTEND>20241130\n${rows}</BANKTRANLIST><LEDGERBAL><BALAMT>${balance}<DTASOF>20241130120000</LEDGERBAL><AVAILBAL><BALAMT>9.99<DTASOF>20241130</AVAILBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1>`;
const checking = entry("DEBIT", "20241101120000[-5:EST]", "-45.20", "A1", "<NAME>ACME BOOKS &amp; TOYS") + entry("CREDIT", "20241102", "1500.00", "A2", "<NAME>ACME PAYROLL\n<MEMO>PPD ID 555") + entry("CHECK", "20241103", "-12.00", "A3", "<CHECKNUM>0001042\n<NAME>CHECK");

describe("QuickBooks and Quicken downloads (QBO, QFX, OFX)", () => {
  it("reads transactions, the account and its balance from a QBO file", async () => {
    const [account] = await accounts(`${ofxHead}<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>Made Up Bank<FID>1</FI><INTU.BID>3000</SONRS></SIGNONMSGSRSV1>${bank(checking)}</OFX>`, "download.qbo");
    expect(account).toMatchObject({ label: "Checking ending in 4321", kind: "bank", subtype: "checking", last4: "4321", bank: "Made Up Bank", balance: { amount: 1442.8, date: "2024-11-30" } });
    expect(short(account.transactions)).toEqual([["2024-11-01", "ACME BOOKS & TOYS", -45.2], ["2024-11-02", "ACME PAYROLL", 1500], ["2024-11-03", "CHECK 1042", -12]]);
  });
  it("reads the XML version, and a card's balance as money owed", async () => {
    const [account] = await accounts(`<?xml version="1.0" encoding="UTF-8"?><?OFX OFXHEADER="200" VERSION="211"?><OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>USD</CURDEF><CCACCTFROM><ACCTID>XXXXXXXXXXXX9876</ACCTID></CCACCTFROM><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20241105000000.000</DTPOSTED><TRNAMT>-80.00</TRNAMT><FITID>B1</FITID><NAME>ACME SHOES</NAME></STMTTRN><STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20241106</DTPOSTED><TRNAMT>300.00</TRNAMT><FITID>B2</FITID><NAME>PAYMENT THANK YOU</NAME></STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>-512.34</BALAMT><DTASOF>20241130</DTASOF></LEDGERBAL></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`);
    expect(account).toMatchObject({ label: "Credit card ending in 9876", kind: "card", balance: { amount: 512.34, date: "2024-11-30" } });
    expect(short(account.transactions)).toEqual([["2024-11-05", "ACME SHOES", -80], ["2024-11-06", "PAYMENT THANK YOU", 300]]);
  });
  it("separates several accounts in one file and leaves out empty ones", async () => {
    const found = await accounts(`${ofxHead}<OFX>${bank(checking)}${bank(entry("INT", "20241130", "1.23", "S1", "<NAME>INTEREST PAID"), "000111225555", "SAVINGS", "900.00")}${bank("", "000111226666")}</OFX>`);
    expect(found.map((account) => [account.label, account.transactions.length, account.balance?.amount])).toEqual([["Checking ending in 4321", 3, 1442.8], ["Savings ending in 5555", 1, 900]]);
  });
  it("corrects a bank that writes card purchases as positive", async () => {
    const [account] = await accounts(`<OFX><CCSTMTRS><CCACCTFROM><ACCTID>1</CCACCTFROM><BANKTRANLIST>${entry("DEBIT", "20241101", "45.20", "1", "<NAME>ACME BOOKS")}${entry("DEBIT", "20241102", "12.00", "2", "<NAME>CORNER CAFE")}${entry("CREDIT", "20241103", "-50.00", "3", "<NAME>PAYMENT")}</BANKTRANLIST></CCSTMTRS></OFX>`);
    expect(short(account.transactions).map((row) => row[2])).toEqual([-45.2, -12, 50]);
  });
  it("uses the memo when the name is cut off or only names the machine", async () => {
    const [account] = await accounts(`<OFX>${bank(entry("DEBIT", "20241101", "-1.00", "1", "<NAME>ACME BOOKS AND TOYS OF GREATER SP\n<MEMO>ACME BOOKS AND TOYS OF GREATER SPRINGFIELD") + entry("DEBIT", "20241102", "-2.00", "2", "<NAME>DEBIT CARD PURCHASE\n<MEMO>CORNER CAFE 11/01") + entry("DEBIT", "20241103", "-3.00", "3", "<MEMO><![CDATA[B&B <Lodging>  Inn]]>"))}</OFX>`);
    expect(account.transactions.map((row) => row.description)).toEqual(["ACME BOOKS AND TOYS OF GREATER SPRINGFIELD", "DEBIT CARD PURCHASE CORNER CAFE 11/01", "B&B <Lodging> Inn"]);
  });
  it("keeps the same IDs when an overlapping file is downloaded later", async () => {
    const first = await accounts(`<OFX>${bank(checking)}</OFX>`), later = await accounts(`<OFX>${bank(checking + entry("DEBIT", "20241201", "-9.00", "A4", "<NAME>CORNER CAFE"))}</OFX>`);
    expect(later[0].transactions.slice(0, 3).map((row) => row.hash)).toEqual(first[0].transactions.map((row) => row.hash));
  });
  it("can be re-read through the mapping page without changing anything", async () => {
    const [account] = await accounts(`<OFX>${bank(checking)}</OFX>`), analysis = analyzeCSV(account.rows), detected = detectMapping(account.rows, analysis, "bank");
    expect(mappingIsSure(analysis, detected)).toBe(true);
    const again = await parseCSVWithMapping(account.rows, detected.mapping, "download.qbo");
    expect(again.map((row) => [row.hash, row.transaction_type])).toEqual(account.transactions.map((row) => [row.hash, row.transaction_type]));
  });
  it("explains files with nothing to import", async () => {
    await expect(accounts(`<OFX>${bank("")}</OFX>`)).rejects.toThrow("wider date range");
    await expect(accounts("<OFX><BANKMSGSRSV1><STMTTRNRS><STATUS><CODE>2000<SEVERITY>ERROR<MESSAGE>Service is down</STATUS></STMTTRNRS></BANKMSGSRSV1></OFX>")).rejects.toThrow("Service is down");
    await expect(accounts("<OFX><INVSTMTMSGSRSV1><INVSTMTRS><INVTRANLIST><BUYSTOCK></BUYSTOCK></INVTRANLIST></INVSTMTRS></INVSTMTMSGSRSV1></OFX>")).rejects.toThrow("investment");
  });
});

describe("Quicken QIF", () => {
  it("reads bank entries, Quicken dates and checks, and skips the opening balance", async () => {
    const [account] = await accounts("!Type:Bank\nD11/ 1'24\nT1,000.00\nPOpening Balance\nL[Checking]\n^\nD11/ 2'24\nU-45.20\nT-45.20\nPAcme Books\nMPaper\nLFun:Books\n^\nD11/ 3'24\nT-12.00\nN1042\n^\nD11/15'24\nT1,500.00\nPAcme Payroll\n^\n", "export.qif");
    expect(short(account.transactions)).toEqual([["2024-11-02", "Acme Books", -45.2], ["2024-11-03", "CHECK 1042", -12], ["2024-11-15", "Acme Payroll", 1500]]);
  });
  it("separates accounts and ignores category lists and investments", async () => {
    const found = await accounts("!Option:AutoSwitch\n!Account\nNEveryday Checking\nTBank\n^\nNBlue Card 9876\nTCCard\n^\n!Clear:AutoSwitch\n!Type:Cat\nNBooks\nD\nE\n^\n!Account\nNEveryday Checking\nTBank\n^\n!Type:Bank\nD11/1/2024\nT-45.20\nPAcme Books\nSFun\n$-40.00\nSTax\n$-5.20\n^\n!Account\nNBlue Card 9876\nTCCard\n^\n!Type:CCard\nD11/2/2024\nT-80.00\nPAcme Shoes\n^\nD11/3/2024\nT300.00\nPPayment Thank You\n^\n!Type:Invst\nD11/3/2024\nNBuy\nT5.00\n^");
    expect(found.map((account) => [account.label, account.kind, account.last4, short(account.transactions)])).toEqual([
      ["Everyday Checking", "bank", null, [["2024-11-01", "Acme Books", -45.2]]],
      ["Blue Card 9876", "card", "9876", [["2024-11-02", "Acme Shoes", -80], ["2024-11-03", "Payment Thank You", 300]]],
    ]);
  });
  it("reads day-first dates and a missing last marker", async () => {
    const [account] = await accounts("!Type:Bank\nD03/11/2024\nT-45,20\nPAcme Books\n^\nD25/11/2024\nT-1.012,00\nPAcme Rent");
    expect(short(account.transactions)).toEqual([["2024-11-03", "Acme Books", -45.2], ["2024-11-25", "Acme Rent", -1012]]);
  });
  it("corrects a card file that writes purchases as positive", async () => {
    const [account] = await accounts("!Type:CCard\nD11/1/2024\nT45.20\nPSTARBUCKS 12\n^\nD11/2/2024\nT9.00\nPNETFLIX\n^\nD11/3/2024\nT-50.00\nPPAYMENT THANK YOU\n^");
    expect(short(account.transactions).map((row) => row[2])).toEqual([-45.2, -9, 50]);
  });
});

describe("QuickBooks Desktop IIF", () => {
  const head = "!TRNS\tTRNSID\tTRNSTYPE\tDATE\tACCNT\tNAME\tAMOUNT\tDOCNUM\tMEMO\n!SPL\tSPLID\tTRNSTYPE\tDATE\tACCNT\tNAME\tAMOUNT\tDOCNUM\tMEMO\n!ENDTRNS\n";
  it("reads money that moved and leaves out bills and invoices", async () => {
    const [account, ...rest] = await accounts(`${head}TRNS\t\tCHECK\t11/1/2024\tChecking\tAcme Books\t-45.20\t1042\tPaper\nSPL\t\tCHECK\t11/1/2024\tOffice\tAcme Books\t45.20\t\t\nENDTRNS\nTRNS\t\tDEPOSIT\t11/2/2024\tChecking\t"Acme ""Best"" Customer"\t1,500.00\t\t\nSPL\t\tDEPOSIT\t11/2/2024\tSales\t\t-1,500.00\t\t\nENDTRNS\nTRNS\t\tINVOICE\t11/3/2024\tAccounts Receivable\tAcme Customer\t900.00\t\t\nENDTRNS\n`, "books.iif");
    expect(rest).toEqual([]);
    expect(short(account.transactions)).toEqual([["2024-11-01", "Acme Books", -45.2], ["2024-11-02", 'Acme "Best" Customer', 1500]]);
  });
  it("uses the account list to find both sides of a transfer", async () => {
    const found = await accounts(`!ACCNT\tNAME\tACCNTTYPE\nACCNT\tChecking\tBANK\nACCNT\tSavings\tBANK\nACCNT\tBlue Card\tCCARD\nACCNT\tFood\tEXP\n${head}TRNS\t\tTRANSFER\t11/1/2024\tChecking\t\t-100.00\t\tTo savings\nSPL\t\tTRANSFER\t11/1/2024\tSavings\t\t100.00\t\tTo savings\nENDTRNS\nTRNS\t\tCREDIT CARD\t11/2/2024\tBlue Card\tCorner Cafe\t-12.00\t\t\nSPL\t\tCREDIT CARD\t11/2/2024\tFood\tCorner Cafe\t12.00\t\t\nENDTRNS\n`);
    expect(found.map((account) => [account.label, account.kind, short(account.transactions)[0][2]])).toEqual([["Checking", "bank", -100], ["Savings", "bank", 100], ["Blue Card", "card", -12]]);
  });
  it("explains a list with no transactions", async () => { await expect(accounts("!ACCNT\tNAME\tACCNTTYPE\nACCNT\tChecking\tBANK\n")).rejects.toThrow("QuickBooks"); });
});

describe("damaged bank downloads", () => {
  it("repairs what it can, asks about the rest, and drops a transaction the bank wrote twice", async () => {
    const twice = entry("DEBIT", "20241104", "-7.00", "D1", "<NAME>CITY BUS");
    const [account] = await accounts(`<OFX>${bank(checking + twice + twice + entry("DEBIT", "20241199", "-9.00", "D2", "<NAME>CORNER CAFE") + entry("DEBIT", "20241106", "-1O.00", "D3", "<NAME>ACME SHOES") + entry("DEBIT", "20241107", "", "D4", "<NAME>CLUB DUES") + entry("OTHER", "20241108", "0.00", "D5", "<NAME>CARD CHECK"))}</OFX>`);
    expect(account.transactions).toHaveLength(5);
    expect(account.issues.map((issue) => [issue.kind, issue.entry?.description ?? issue.message, issue.entry?.amount])).toEqual([["fix", "CORNER CAFE", 9], ["check", "ACME SHOES", 10], ["fix", "CLUB DUES", null], ["left", "The amount is zero", undefined], ["left", "Listed twice under the same bank ID", undefined]]);
    expect(account.warnings).toEqual([]);
  });
  it("keeps what arrived when a download was cut off, and says so", async () => {
    const [account] = await accounts(`<OFX>${bank(checking)}</OFX>`.split("<LEDGERBAL>")[0].replace("</BANKTRANLIST>", "<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>2024"));
    expect(account.transactions).toHaveLength(3);
    expect(account.warnings[0]).toContain("stops before its end");
    expect(account.issues).toMatchObject([{ kind: "left" }]);
  });
  it("asks about QIF entries it can’t read", async () => {
    const [account] = await accounts("!Type:Bank\nD11/2'24\nT-45.20\nPAcme Books\n^\nD13/45/2024\nT-5.00\nPCorner Cafe\n^\nD11/3'24\nPAcme Shoes\n^");
    expect(account.issues.map((issue) => [issue.kind, issue.entry?.description, issue.entry?.date])).toEqual([["fix", "Corner Cafe", "2024-11-02"], ["fix", "Acme Shoes", "2024-11-03"]]);
  });
});

describe("Excel", () => {
  it("finds the sheet and table with transactions in an .xlsx file", async () => {
    const reading = await readStatementFile(await fixture("checking.xlsx"));
    if (reading.kind !== "table") throw new Error("not a table");
    expect(reading).toMatchObject({ format: "excel", sheet: "Checking", otherSheets: ["Savings"] });
    expect(short((await parseTable(reading.rows, "checking.xlsx", { skipTemplate: true })).transactions)).toEqual([["2024-11-01", "ACME BOOKS & CAFÉ", -45.2], ["2024-11-02", "ACME PAYROLL", 1500], ["2024-11-03", "CORNER CAFE", -12.05], ["2024-11-15", "CITY ELECTRIC", -0.3]]);
  });
  it("reads an older .xls file, whatever it is named", async () => {
    const old = await fixture("checking.xls"), reading = await readStatementFile(new File([old], "statement"));
    if (reading.kind !== "table") throw new Error("not a table");
    expect(short((await parseTable(reading.rows, "statement", { skipTemplate: true })).transactions)).toEqual([["2024-11-01", "ACME BOOKS & CAFÉ", -45.2], ["2024-11-02", "ACME PAYROLL", 1500], ["2024-11-03", "CORNER CAFE", -12.05], ["2024-11-15", "CITY ELECTRIC", -0.3]]);
  });
  it.each([
    ["a web page named .xls", "<html><body><table><tr><td>Made Up Bank</td></tr></table><table border=1><tr><th>Date</th><th>Description</th><th>Amount</th></tr><tr><td>11/01/2024</td><td>ACME BOOKS &amp; TOYS<br></td><td>-45.20</td></tr><tr><td>11/02/2024</td><td><b>ACME</b> PAYROLL</td><td>1,500.00</td></tr></table></body></html>"],
    ["Excel 2003 XML", '<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Checking"><Table><Row><Cell><Data ss:Type="String">Date</Data></Cell><Cell><Data ss:Type="String">Description</Data></Cell><Cell ss:Index="4"><Data ss:Type="String">Amount</Data></Cell></Row><Row><Cell><Data ss:Type="DateTime">2024-11-01T00:00:00.000</Data></Cell><Cell><Data ss:Type="String">ACME BOOKS &amp; TOYS</Data></Cell><Cell ss:Index="4"><Data ss:Type="Number">-45.2</Data></Cell></Row><Row><Cell><Data ss:Type="DateTime">2024-11-02T00:00:00.000</Data></Cell><Cell><Data ss:Type="String">ACME PAYROLL</Data></Cell><Cell ss:Index="4"><Data ss:Type="Number">1500</Data></Cell></Row></Table></Worksheet></Workbook>'],
  ])("reads %s", async (_, text) => {
    const reading = await readStatementFile(file(text, "statement.xls"));
    if (reading.kind !== "table") throw new Error("not a table");
    expect(short((await parseTable(reading.rows, "statement.xls", { skipTemplate: true })).transactions)).toEqual([["2024-11-01", "ACME BOOKS & TOYS", -45.2], ["2024-11-02", "ACME PAYROLL", 1500]]);
  });
});

describe("telling files apart", () => {
  it("knows a PDF by its contents", async () => expect(await readStatementFile(file("%PDF-1.7\n...", "statement"))).toEqual({ kind: "pdf" }));
  it("reads a comma file with no extension", async () => expect(await readStatementFile(file("Date,Description,Amount\n11/01/2024,ACME,-1.00", "transactions"))).toMatchObject({ kind: "table", format: "csv" }));
  it.each([
    ["photo.heic", "anything", "screenshots"], ["books.qbw", "x\u0000y", "company file"], ["money.qdf", "x\u0000y", "Quicken data file"], ["notes.docx", "x\u0000y", "can’t read"],
    ["statement.csv", "<!DOCTYPE html><html><body>Please sign in</body></html>", "signed you out"], ["letter.txt", "Dear customer\nThank you for banking with us", "couldn’t find any transactions"], ["empty.csv", "", "empty"],
    ["broken.xlsx", "PK\u0003\u0004 cut off", "partly downloaded"],
  ])("explains %s", async (name, text, message) => { await expect(readStatementFile(file(text, name))).rejects.toThrow(message); });
});
