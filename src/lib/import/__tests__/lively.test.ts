import { describe, expect, it } from "vitest";
import { fingerprints, loadKnownRows, matchUpload, type KnownRow, type UploadedRow } from "../../agents/upload-matching";
import { STILL_PENDING } from "../read-rows";
import { correctStatement, openStatement, readStatement, signExample } from "../statement";

const HEADINGS = "Date,Transaction Name,Transaction Type,Transaction Description 1,Amount,Notes";
const PENDING_TRANSFER = "12/22/2026,Pending Investment Transfer,InvestmentDebit,Transfer to Investment Account,-150,";
const PENDING_CONTRIBUTION = "12/21/2026,Pending Contribution,Contribution,MADE-UP EMPLOYER INC,150,";
const CONTRIBUTION = "12/15/2026,Contribution,Contribution,MADE-UP EMPLOYER INC,150,";
const TRANSFER = "12/14/2026,Investment Transfer,InvestmentDebit,Transfer to Investment Account,-150,";
const INTEREST = "11/30/2026,Interest,Interest,Interest Earned,0.03,";

async function read(...lines: string[]) {
  const [source] = await openStatement(new File([[HEADINGS, ...lines].join("\n")], "Lively HSA Transactions.csv"), async () => { throw new Error("not a PDF"); });
  return { source, reading: readStatement(source, { kind: "bank" }) };
}
const short = ({ reading }: Awaited<ReturnType<typeof read>>) => reading.transactions.map((row) => [row.date, row.description, row.transaction_type, row.amount]);

describe("a Lively HSA download", () => {
  it("leaves out what is still pending and says so", async () => {
    const file = await read(PENDING_TRANSFER, PENDING_CONTRIBUTION, CONTRIBUTION, TRANSFER);
    expect(short(file)).toEqual([
      ["2026-12-15", "Contribution - MADE-UP EMPLOYER INC", "income", 150],
      ["2026-12-14", "Investment Transfer - Transfer to Investment Account", "expense", 150],
    ]);
    expect(file.reading.issues.map((issue) => [issue.kind, issue.message])).toEqual([["left", STILL_PENDING], ["left", STILL_PENDING]]);
  });

  it("adds a pending one once it posts", async () => {
    expect(short(await read(PENDING_TRANSFER))).toEqual([]);
    expect(short(await read(PENDING_TRANSFER.replace("Pending ", "")))).toEqual([["2026-12-22", "Investment Transfer - Transfer to Investment Account", "expense", 150]]);
  });

  it("leaves out a declined one, but goes by Lively's label and not by a name", async () => {
    const file = await read(CONTRIBUTION.replace("Contribution,", "Declined Contribution,"), CONTRIBUTION.replace("MADE-UP EMPLOYER INC", "PENDING PLUMBING LLC"));
    expect(short(file)).toEqual([["2026-12-15", "Contribution - PENDING PLUMBING LLC", "income", 150]]);
    expect(file.reading.issues.map((issue) => issue.message)).toEqual(["Declined or cancelled"]);
  });

  it.each([["money in", CONTRIBUTION, "income"], ["money out", TRANSFER, "expense"], ["a few cents", INTEREST, "income"]])("knows which way a single row went: %s", async (_what, line, type) => {
    const { reading } = await read(line);
    expect(reading).toMatchObject({ ready: true, signsSure: true, transactions: [{ transaction_type: type }] });
    expect(signExample(reading)).not.toBeNull();
  });

  it("says the name once when the detail is empty or the same", async () => {
    expect(short(await read("11/30/2026,Interest,Interest,,0.03,", "10/31/2026,Interest,Interest,Interest,0.04,")).map((row) => row[1])).toEqual(["Interest", "Interest"]);
  });

  it("keeps a corrected description exactly as the person wrote it", async () => {
    const { source, reading } = await read(CONTRIBUTION, TRANSFER.replace("-150", "oops"));
    const broken = reading.issues.find((issue) => issue.kind === "fix")!;
    const fix = (description: string) => correctStatement(source, reading, { [broken.id]: { include: true, entry: { date: "2026-12-14", description, amount: 150, direction: "out" } } }).transactions[1];
    expect(fix("Moved to investments")).toMatchObject({ description: "Moved to investments", transaction_type: "expense", amount: 150 });
    expect(fix(broken.entry!.description).description).toBe("Investment Transfer - Transfer to Investment Account");
  });

  it("reads another bank's file with a similar column the way it did before", async () => {
    const [source] = await openStatement(new File(["Date,Transaction Name,Amount\n12/15/2026,Pending Plumbing,-40.00\n12/14/2026,Paycheck,900.00"], "bank.csv"), async () => { throw new Error("not a PDF"); });
    expect(readStatement(source, { kind: "bank" }).transactions.map((row) => row.description)).toEqual(["Pending Plumbing", "Paycheck"]);
  });
});

describe("a Lively HSA upload from an AI agent", () => {
  const PLACE = { kind: "account", id: 1 } as const;
  /** The rows of a file, the way an upload hands them on to be matched. */
  async function upload(...lines: string[]) {
    const { source, reading } = await read(...lines);
    const rows = reading.transactions.map((row): UploadedRow => {
      const cells = JSON.parse(row.originalData as string) as string[];
      return { date: row.date, description: row.description, type: row.transaction_type, amount: row.amount, original: Object.fromEntries(cells.flatMap((value, at) => (value ? [[source.rows[0][at], value]] : []))) };
    });
    const prints = fingerprints(PLACE, rows);
    return rows.map((row, at) => ({ ...row, ...prints[at] }));
  }
  const saved = (description: string): KnownRow => ({
    id: null, status: "already_saved", sameAccount: true, uploaded: true,
    looks: [{ hash: "bank-activity:1", type: "income", amount: 150, description, descriptions: new Set([description.toLowerCase()]), merchant: null, reference: null, days: { shown: "2026-12-15", purchased: "2026-12-15", posted: "2026-12-15" } }],
  });
  const statuses = async (rows: Awaited<ReturnType<typeof upload>>, here: KnownRow[]) => matchUpload(rows, here, () => false).map((row) => row.status);

  it("recognizes a contribution the earlier importer saved, with no warning", async () => {
    expect(await statuses(await upload(PENDING_TRANSFER, CONTRIBUTION), [saved("Contribution - MADE-UP EMPLOYER INC")])).toEqual(["already_saved"]);
  });

  it("gives a row the same fingerprint as when it is sent as a list", async () => {
    const [fromFile] = await upload(CONTRIBUTION);
    const [listed] = fingerprints(PLACE, [{ date: "2026-12-15", description: "Contribution - MADE-UP EMPLOYER INC", type: "income", amount: 150, original: { Date: "2026-12-15" } }]);
    expect(fromFile.hash).toBe(listed.hash);
  });

  it("recognizes one that was uploaded when only the detail was read", async () => {
    const queued = {
      id: 7, hash: "bank:before", status: "pending", transaction_date: "2026-12-15", description: "MADE-UP EMPLOYER INC", merchant: null, amount: 150, transaction_type: "income",
      original_data: { Date: "12/15/2026", "Transaction Name": "Contribution", "Transaction Type": "Contribution", "Transaction Description 1": "MADE-UP EMPLOYER INC", Amount: "150" },
      imported_transaction_id: null, source_batch_id: "a", target_account_id: 1, target_credit_card_id: null,
    };
    const db = { from: (table: string) => {
      const query: object = new Proxy({}, { get: (_target, key) => key === "then" ? (done: (result: unknown) => void) => done({ data: table === "queued_imports" ? [queued] : [], error: null }) : () => query });
      return query;
    } };
    const here = await loadKnownRows({ db, budgetId: 1 } as unknown as Parameters<typeof loadKnownRows>[0], { ...PLACE, name: "HSA" } as Parameters<typeof loadKnownRows>[1], ["2026-12-15"]);
    expect(here).toHaveLength(1);
    expect(await statuses(await upload(CONTRIBUTION), here)).toEqual(["already_waiting"]);
  });

  it("still adds a second contribution of the same amount on the same day", async () => {
    expect(await statuses(await upload(CONTRIBUTION, CONTRIBUTION), [saved("Contribution - MADE-UP EMPLOYER INC")])).toEqual(["already_saved", "new"]);
  });
});
