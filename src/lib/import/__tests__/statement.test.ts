import { describe, expect, it, vi } from "vitest";
import { analyzeCSV } from "../../column-analyzer";
import { detectMapping } from "../detect-mapping";
import { inOtherBudget, matchAccount } from "../match-account";
import { applyFixes, readRows } from "../read-rows";
import { correctStatement, openStatement, readStatement, signExample } from "../statement";

const noPdf = vi.fn(async () => { throw new Error("not a PDF"); });
const open = async (text: string, name = "export.csv") => openStatement(new File([text], name), noPdf);
const ofx = (accounts: string) => `OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1>${accounts}</BANKMSGSRSV1></OFX>`;
const account = (last4: string, type: string, rows: string) => `<STMTTRNRS><STMTRS><CURDEF>USD<BANKACCTFROM><BANKID>1<ACCTID>99990000${last4}<ACCTTYPE>${type}</BANKACCTFROM><BANKTRANLIST>${rows}</BANKTRANLIST><LEDGERBAL><BALAMT>812.40<DTASOF>20260301</LEDGERBAL></STMTRS></STMTTRNRS>`;
const entry = (id: string, date: string, amount: string, name: string) => `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${date}<TRNAMT>${amount}<FITID>${id}<NAME>${name}</STMTTRN>`;

describe("opening a statement", () => {
  it("gives each account in a file its own part, with its balance", async () => {
    const sources = await open(ofx(account("1111", "CHECKING", entry("a", "20260203", "-12.50", "CORNER CAFE")) + account("2222", "SAVINGS", entry("b", "20260204", "40.00", "INTEREST"))), "download.qbo");
    expect(sources.map((source) => [source.kind, source.last4, source.rows.length, source.balance?.amount])).toEqual([["bank", "1111", 2, 812.4], ["bank", "2222", 2, 812.4]]);
    expect(new Set(sources.map((source) => source.key)).size).toBe(2);
    expect(readStatement(sources[0])).toMatchObject({ ready: true, signsSure: true, transactions: [{ transaction_type: "expense", amount: 12.5 }] });
  });
  it("reads the account number in a file name but not a year", async () => {
    const text = "Date,Description,Amount\n01/02/2026,Cafe,-4.00\n01/03/2026,Store,-9.00";
    expect((await open(text, "Chase4321_Activity20260101.csv"))[0].last4).toBe("4321");
    expect((await open(text, "statement 2026.csv"))[0].last4).toBeNull();
  });
  it("asks which way amounts go only when the file does not say", async () => {
    const [unsure] = await open("Date,Description,Amount\n01/02/2026,Alpha Goods,40.00\n01/05/2026,Beta Goods,18.00\n01/09/2026,Gamma Goods,22.00");
    const first = readStatement(unsure, { kind: "bank" });
    expect(first.signsSure).toBe(false);
    expect(signExample(first)?.description).toBe("Alpha Goods");
    expect(readStatement(unsure, { kind: "bank", positive: "out" })).toMatchObject({ signsSure: true, transactions: [{ transaction_type: "expense" }, { transaction_type: "expense" }, { transaction_type: "expense" }] });
    expect(readStatement(unsure, { kind: "bank", positive: "in" }).transactions.every((row) => row.transaction_type === "income")).toBe(true);
  });
  it("sends a file whose columns make no sense to the matching page instead of importing nonsense", async () => {
    const [source] = await open("Thing,Other,More\nalpha,beta,gamma\ndelta,epsilon,zeta\neta,theta,iota");
    expect(readStatement(source).ready).toBe(false);
  });
  it("ignores a saved template that was made for another layout", async () => {
    const [source] = await open("Date,Description,Amount\n01/02/2026,Paycheck,900.00\n01/03/2026,Store,-9.00\n01/04/2026,Cafe,-4.00");
    const mapping = { dateColumn: 1, descriptionColumn: 0, amountColumn: 2, debitColumn: null, creditColumn: null, transactionTypeColumn: null, statusColumn: null, amountSignConvention: "positive_is_income" as const, dateFormat: null, hasHeaders: true };
    expect(readStatement(source, { template: { userId: "u", id: 1, fingerprint: "f", columnCount: 3, mapping } })).toMatchObject({ templateFailed: true, ready: false, template: null });
  });
  it("keeps a correction when the same file is matched again later", async () => {
    const [source] = await open("Date,Description,Amount\n01/02/2026,Paycheck,900.00\n01/03/2026,Hardware,oops\n01/04/2026,Cafe,-4.00\n01/05/2026,Store,-9.00");
    const reading = readStatement(source), broken = reading.issues.find((issue) => issue.kind === "fix")!;
    expect(broken.original).toContain("oops");
    const saved = correctStatement(source, reading, { [broken.id]: { include: true, entry: { date: "2026-01-03", description: "Hardware", amount: 31.2, direction: "out" } } });
    expect(saved.transactions.find((row) => row.description === "Hardware")).toMatchObject({ amount: 31.2, transaction_type: "expense", date: "2026-01-03" });
    const again = readRows(saved.rows, detectMapping(saved.rows, analyzeCSV(saved.rows), null).mapping, { accepted: saved.accepted });
    expect(again.transactions.map((row) => row.hash)).toEqual(saved.transactions.map((row) => row.hash));
    expect(again.issues.filter((issue) => issue.kind === "fix")).toEqual([]);
  });
  it("gives the matching page the same answer the upload page had for labeled files", async () => {
    const [source] = await open(ofx(account("1111", "CHECKING", entry("a", "20260203", "-12.50", "CORNER CAFE") + entry("b", "20260204", "-30.00", "FUEL STOP") + entry("c", "20260206", "850.00", "PAYROLL"))), "download.qfx");
    const reading = readStatement(source), { mapping } = detectMapping(source.rows, reading.analysis, "bank");
    expect(readRows(source.rows, mapping, { accepted: source.accepted }).transactions.map((row) => [row.hash, row.transaction_type])).toEqual(reading.transactions.map((row) => [row.hash, row.transaction_type]));
  });
  it("leaves the table alone when nothing was corrected", async () => {
    const [source] = await open("Date,Description,Amount\n01/02/2026,Paycheck,900.00\n01/03/2026,Store,-9.00");
    const reading = readStatement(source);
    expect(applyFixes(source.rows, reading.mapping, reading.issues, {}).data).toEqual(source.rows);
  });
});

describe("choosing the account for a file", () => {
  const accounts = [{ id: 1, name: "Everyday Checking 4321", account_type: "checking" }, { id: 2, name: "Rainy Day", account_type: "savings" }], cards = [{ id: 7, name: "Blue Visa" }];
  const file = (patch: object) => ({ kind: null, label: null, last4: null, fileName: "x.csv", ...patch });
  it("matches by the account number, the name, or the only account of that kind", () => {
    expect(matchAccount(file({ last4: "4321" }), accounts, cards)).toBe("account-1");
    expect(matchAccount(file({ kind: "card", label: "Blue Visa Card" }), accounts, cards)).toBe("card-7");
    expect(matchAccount(file({ kind: "bank", label: "Savings ending in 9999", last4: "9999" }), accounts, cards)).toBe("account-2");
  });
  it("does not guess when a number says it is a different account, or nothing is known", () => {
    expect(matchAccount(file({ kind: "bank", label: "Checking ending in 8888", last4: "8888" }), accounts, cards)).toBe("none");
    expect(matchAccount(file({}), accounts, cards)).toBe("none");
    expect(matchAccount(file({ kind: "card" }), accounts, [...cards, { id: 8, name: "Store card" }])).toBe("none");
  });
  describe("with another budget", () => {
    const budget = { id: 2, name: "Rentals" }, oak = { kind: "cash" as const, id: 1, name: "Oak Checking 8888", type: "checking", budget }, visa = { kind: "cards" as const, id: 1, name: "Rental Visa", budget };
    const elsewhere = (patch: object, others = [oak, visa, { kind: "loans" as const, id: 1, name: "Mortgage 7777", budget }]) => inOtherBudget(file(patch), accounts, cards, { records: others, away: [] });
    it("finds the one a file names there, when it names nothing here", () => {
      expect(elsewhere({ kind: "bank", label: "Checking ending in 8888", last4: "8888" })).toEqual({ sure: true, records: [oak] });
      expect(elsewhere({ kind: "card", label: "Rental Visa Card" })).toEqual({ sure: true, records: [visa] });
      expect(elsewhere({ last4: "4321" })).toBeNull();
      // Files aren't imported for a loan.
      expect(elsewhere({ last4: "7777" })).toBeNull();
    });
    it("doesn't take the only one here for a match when there's one like it there", () => {
      expect(matchAccount(file({ kind: "bank" }), accounts, cards)).toBe("account-1");
      expect(elsewhere({ kind: "bank" })).toEqual({ sure: false, records: [oak] });
      expect(elsewhere({ kind: "card" })).toEqual({ sure: false, records: [visa] });
      // It shows another number, it's another sort, or there's no telling what the file is.
      expect(elsewhere({ kind: "bank", last4: "5555" })).toBeNull();
      expect(elsewhere({ kind: "bank", label: "Savings" })).toBeNull();
      expect(elsewhere({})).toBeNull();
    });
    it("doesn't either when one like it moved out of their sight, or nobody could check", () => {
      const moved = (patch: object, records = [visa]) => inOtherBudget(file(patch), accounts, cards, { records, away: [{ kind: "cash", type: "checking" }, { kind: "cards" }] });
      expect(moved({ kind: "bank", label: "Checking ending in 5555", last4: "5555" })).toEqual({ sure: false, records: [], hidden: "moved" });
      expect(moved({ kind: "card" })).toEqual({ sure: false, records: [visa], hidden: "moved" });
      // It names one, or it's another sort.
      expect(moved({ last4: "4321" })).toBeNull();
      expect(moved({ kind: "card", label: "Rental Visa Card" })).toEqual({ sure: true, records: [visa] });
      expect(moved({ kind: "bank", label: "Savings" })).toBeNull();
      const unknown = (patch: object) => inOtherBudget(file(patch), accounts, cards, null);
      expect(unknown({ kind: "bank" })).toEqual({ sure: false, records: [], hidden: "unknown" });
      expect([unknown({ last4: "4321" }), unknown({})]).toEqual([null, null]);
    });
  });
});
