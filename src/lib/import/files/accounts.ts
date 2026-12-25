import type { ParsedTransaction } from "../../import-types";
import type { ColumnMapping } from "../../mapping-templates";
import type { AccountKind } from "../direction";
import type { RowIssue } from "../issues";
import { readRows } from "../read-rows";

/**
 * Bank download files already say what each value means, so nobody has to match columns.
 * Each account becomes the same kind of table a CSV would, which keeps review, duplicate
 * checks, corrections and "change mapping" working the same way for every format.
 */
export interface FileRecord {
  /** The file's own text when it is not a date we can read, so it can be repaired or shown. */
  date: string;
  description: string;
  /** Negative is money out of the account, for bank accounts and cards alike. Text when unreadable. */
  amount: number | string;
  memo?: string;
  check?: string;
  category?: string;
  id?: string;
  /** Anything about this row a person should confirm. */
  doubt?: string;
}
export interface FileAccount {
  key: string;
  /** What to call it on screen, such as "Checking ending in 4321". */
  label: string;
  kind: AccountKind;
  subtype: "checking" | "savings" | "card" | null;
  last4: string | null;
  bank: string | null;
  /** Positive for money in a bank account; for a card, what is owed. */
  balance: { amount: number; date: string | null } | null;
  rows: string[][];
  transactions: ParsedTransaction[];
  issues: RowIssue[];
  warnings: string[];
  /** Notes for rows by position, kept so the table can be read again after a correction. */
  doubts: Record<number, string>;
  /** Rows that need no second look, by position. */
  accepted: number[];
}
export const accountHeadings = ["Date", "Description", "Amount", "Transaction Type", "Memo", "Check Number", "Category", "Transaction ID"];
export const accountMapping: ColumnMapping = {
  dateColumn: 0, descriptionColumn: 1, amountColumn: 2, debitColumn: null, creditColumn: null, transactionTypeColumn: null, statusColumn: null,
  amountSignConvention: "positive_is_income", dateFormat: null, hasHeaders: true,
};

interface Extras { leftOut?: { message: string; original: string }[]; warnings?: string[]; /** The file proves its own rows, so repeats are real. */ proven?: boolean }
export function buildAccount(info: Pick<FileAccount, "key" | "label" | "kind" | "subtype" | "last4" | "bank" | "balance">, records: FileRecord[], extras: Extras = {}): FileAccount {
  const rows = [accountHeadings], doubts: Record<number, string> = {};
  for (const record of records) {
    const amount = typeof record.amount === "number" ? Math.round(record.amount * 100) / 100 : null;
    const description = record.description.replace(/\s+/g, " ").trim() || record.memo?.trim() || (record.date && record.amount !== "" ? "No description" : "");
    if (record.doubt) doubts[rows.length] = record.doubt;
    rows.push([record.date, description, amount === null ? String(record.amount) : amount.toFixed(2), amount === null ? "" : amount < 0 ? "expense" : "income", record.memo ?? "", record.check ?? "", record.category ?? "", record.id ?? ""]);
  }
  const accepted = extras.proven ? rows.map((_, index) => index).slice(1) : [];
  const { transactions, issues, warnings } = readRows(rows, accountMapping, { doubts, accepted });
  return { ...info, rows, transactions, doubts, accepted, warnings: [...extras.warnings ?? [], ...warnings],
    issues: [...issues, ...(extras.leftOut ?? []).map((row, index): RowIssue => ({ id: `left-${index}`, kind: "left", message: row.message, original: row.original, row: null, entry: null, include: false }))] };
}

export function accountLabel(subtype: FileAccount["subtype"], last4: string | null, name?: string | null) {
  const base = name?.trim() || (subtype === "card" ? "Credit card" : subtype === "savings" ? "Savings" : subtype === "checking" ? "Checking" : "Account");
  return last4 ? `${base} ending in ${last4}` : base;
}
