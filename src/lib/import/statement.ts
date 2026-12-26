import { analyzeCSV, type CSVAnalysisResult } from "../column-analyzer";
import type { ColumnMapping, CSVImportTemplate } from "../mapping-templates";
import { detectMapping, mappingIsSure } from "./detect-mapping";
import type { AccountKind, Direction } from "./direction";
import { accountMapping, type FileAccount } from "./files/accounts";
import { readStatementFile } from "./files";
import { applyFixes, readRows, type RowReading } from "./read-rows";
import type { RowFixes } from "./issues";

/**
 * One uploaded account, whatever file it came from. The upload page, first-time setup and emailed
 * statements all start here, so a format added once works in every place.
 */
export interface StatementSource {
  key: string;
  fileName: string;
  format: "csv" | "excel" | "ofx" | "qif" | "iif" | "pdf";
  /** What the file calls the account. Null for a plain table. */
  label: string | null;
  kind: AccountKind;
  last4: string | null;
  balance: FileAccount["balance"];
  rows: string[][];
  /** False when columns had to be worked out, so a person may need to match them. */
  labeled: boolean;
  doubts?: Record<number, string>;
  accepted: number[];
  warnings: string[];
  leftOut: FileAccount["issues"];
}
export type PdfReply = { account: FileAccount };

const fromAccount = (account: FileAccount, fileName: string, format: StatementSource["format"]): StatementSource => ({
  key: `${fileName}:${account.key}`, fileName, format, label: account.label, kind: account.kind, last4: account.last4, balance: account.balance, rows: account.rows, labeled: true,
  doubts: account.doubts, accepted: account.accepted, warnings: account.warnings, leftOut: account.issues.filter((issue) => issue.row === null),
});
/** "Chase4321_Activity20241101.csv" names the account. A year or a full date does not. */
function endingFromName(name: string) {
  const found = name.replace(/\.[a-z]+$/i, "").match(/(?:^|[^\d])(?:[x*]*)(\d{4})(?=$|[^\d])/i)?.[1];
  return found && !/^(?:19|20)\d\d$/.test(found) ? found : null;
}

/** Open a file into one source for each account in it. PDFs are read by whatever the caller passes in. */
export async function openStatement(file: File, readPdf: (file: File) => Promise<PdfReply>): Promise<StatementSource[]> {
  const reading = await readStatementFile(file);
  if (reading.kind === "pdf") return [fromAccount((await readPdf(file)).account, file.name, "pdf")];
  if (reading.kind === "accounts") return reading.accounts.map((account) => fromAccount(account, file.name, reading.format));
  return [{
    key: file.name, fileName: file.name, format: reading.format, label: null, kind: null, last4: endingFromName(file.name), balance: null, rows: reading.rows, labeled: false, accepted: [], leftOut: [],
    warnings: reading.otherSheets.length ? [`We used the sheet “${reading.sheet}”. This file also has transactions on ${reading.otherSheets.map((name) => `“${name}”`).join(" and ")}. To import those too, save each sheet as its own file.`] : [],
  }];
}

export interface StatementReading extends RowReading {
  analysis: CSVAnalysisResult;
  mapping: ColumnMapping;
  /** Columns are known well enough to import without matching them by hand. */
  ready: boolean;
  /** False when a person should say whether an example was money in or out. */
  signsSure: boolean;
  template: CSVImportTemplate | null;
  /** A template was saved for this layout but it could not read this file. */
  templateFailed: boolean;
}
export interface ReadStatementOptions {
  kind?: AccountKind;
  template?: CSVImportTemplate | null;
  /** The person's answer to which way an example went. */
  positive?: Direction | null;
}

/** Too many unreadable rows means the columns are wrong, not the rows. */
const mostlyBroken = (reading: RowReading) => {
  const broken = reading.issues.filter((issue) => issue.kind === "fix").length;
  return !reading.transactions.length || (broken > 5 && broken > (reading.transactions.length + broken) * 0.3);
};
export function readStatement(source: StatementSource, options: ReadStatementOptions = {}): StatementReading {
  const extra = { accepted: source.accepted, doubts: source.doubts }, analysis = analyzeCSV(source.rows);
  const finish = (reading: RowReading, rest: Omit<StatementReading, keyof RowReading | "analysis">): StatementReading => ({ ...reading, issues: [...reading.issues, ...source.leftOut], warnings: [...source.warnings, ...reading.warnings], analysis, ...rest });
  if (source.labeled) return finish(readRows(source.rows, accountMapping, extra), { mapping: accountMapping, ready: true, signsSure: true, template: null, templateFailed: false });
  let templateFailed = false;
  if (options.template) {
    try {
      const reading = readRows(source.rows, options.template.mapping, extra);
      if (!mostlyBroken(reading)) return finish(reading, { mapping: options.template.mapping, ready: true, signsSure: true, template: options.template, templateFailed });
    } catch { /* Saved for a different layout. Fall through to a fresh look. */ }
    templateFailed = true;
  }
  const detected = detectMapping(source.rows, analysis, options.kind ?? source.kind), { mapping } = detected;
  if (options.positive && !detected.signsSure && mapping.amountColumn !== null) mapping.amountSignConvention = options.positive === "in" ? "positive_is_income" : "positive_is_expense";
  let reading: RowReading;
  try { reading = readRows(source.rows, mapping, extra); } catch { reading = { transactions: [], issues: [], warnings: [] }; }
  return finish(reading, { mapping, ready: !templateFailed && mappingIsSure(analysis, { mapping, signsSure: true }) && !mostlyBroken(reading), signsSure: detected.signsSure || !!options.positive, template: null, templateFailed });
}

/** Save a person's corrections into the table that is stored with the import. */
export function correctStatement(source: StatementSource, reading: StatementReading, fixes: RowFixes) {
  const { data, accepted } = applyFixes(source.rows, reading.mapping, reading.issues, fixes, source.accepted);
  // Notes were tied to row positions. The person has now seen them.
  return { rows: data, accepted, transactions: readRows(data, reading.mapping, { accepted }).transactions };
}
/** An amount to ask about: a real one, large enough to remember. */
export function signExample(reading: StatementReading) {
  return [...reading.transactions].sort((a, b) => b.amount - a.amount).find((row) => row.amount < 5000) ?? reading.transactions[0] ?? null;
}
