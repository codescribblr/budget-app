import type { CSVAnalysisResult } from "../column-analyzer";
import { detectStatusColumnIndex } from "../csv-parser-helpers";
import type { ColumnMapping } from "../mapping-templates";
import { detectSigns, typeDirection, type AccountKind } from "./direction";
import { parseStatementDate } from "./files/dates";
import { livelyColumns } from "./files/lively";
import { commaDecimals, parseMoney } from "./files/money";

const typeHeader = /^(?:transaction |txn |trans |entry |debit\/credit |dr\/cr ?)?(?:type|indicator)$|^(?:type|details|debit\/credit|credit\/debit|dr\/cr|cr\/dr|d\/c|c\/d|credit debit indicator|debit or credit)$/i;

/** The column whose cells say credit or debit, if there is one. Dates and amounts can never be it. */
export function findTypeColumn(rows: string[][], headers: string[] | null, skip: Set<number>, kind: AccountKind = null): number | null {
  let best: { index: number; score: number } | null = null;
  const width = Math.max(0, ...rows.slice(0, 50).map((row) => row.length));
  for (let index = 0; index < width; index++) {
    if (skip.has(index)) continue;
    const values = rows.map((row) => row[index]?.trim() ?? "").filter(Boolean);
    if (!values.length || values.some((value) => value.length > 40)) continue;
    if (values.filter((value) => /\d/.test(value) && (parseMoney(value) || parseStatementDate(value))).length > values.length * 0.2) continue;
    const known = values.filter((value) => typeDirection(value, kind)).length / values.length;
    const named = typeHeader.test(headers?.[index]?.trim().replace(/_/g, " ") ?? "");
    // A real type column repeats a few words. A description column that says "debit" now and then does not.
    const repeats = new Set(values.map((value) => value.toUpperCase())).size <= Math.max(2, values.length * 0.5);
    if (known < (named ? 0.5 : 0.7) || !(named || repeats)) continue;
    const score = known + (named ? 1 : 0);
    if (!best || score > best.score) best = { index, score };
  }
  return best?.index ?? null;
}

export interface DetectedMapping { mapping: ColumnMapping; /** False when a person should confirm which sign means spending. */ signsSure: boolean }

/** One place decides how a table is read, so the upload, the mapping page and setup always agree. */
export function detectMapping(data: string[][], analysis: CSVAnalysisResult, kind: AccountKind = null): DetectedMapping {
  const lively = livelyColumns(data[0]);
  // Its columns are known, and money out always has a minus sign.
  if (lively) return { signsSure: true, mapping: {
    dateColumn: lively.date, descriptionColumn: lively.detail, amountColumn: lively.amount, debitColumn: null, creditColumn: null,
    transactionTypeColumn: null, statusColumn: null, amountSignConvention: "positive_is_income", dateFormat: analysis.dateFormat, hasHeaders: true,
  } };
  const rows = analysis.hasHeaders ? data.slice(1) : data, headers = analysis.hasHeaders ? data[0] : null;
  const both = analysis.debitColumn !== null && analysis.creditColumn !== null;
  const base: ColumnMapping = {
    dateColumn: analysis.dateColumn, descriptionColumn: analysis.descriptionColumn,
    amountColumn: both ? null : analysis.amountColumn, debitColumn: analysis.debitColumn, creditColumn: analysis.creditColumn,
    transactionTypeColumn: null, statusColumn: null, amountSignConvention: both ? "separate_debit_credit" : "positive_is_expense",
    dateFormat: analysis.dateFormat, hasHeaders: analysis.hasHeaders,
  };
  const used = () => new Set([base.dateColumn, base.amountColumn, base.descriptionColumn, base.debitColumn, base.creditColumn, base.transactionTypeColumn].filter((index): index is number => index !== null));
  let signsSure = true;
  if (!both && base.amountColumn !== null) {
    const column = base.amountColumn, decimal = commaDecimals(rows.map((row) => row[column]));
    let typeColumn = findTypeColumn(rows, headers, used(), kind);
    const signed = rows.map((row) => ({ row, amount: parseMoney(row[column], decimal)?.value ?? 0 })).filter((entry) => entry.amount);
    const mixed = signed.some((entry) => entry.amount > 0) && signed.some((entry) => entry.amount < 0);
    // Some files describe each row only as "Withdrawal" or "Deposit". Then one column is both the description and the type.
    if (typeColumn === null && !mixed && base.descriptionColumn !== null) {
      const described = base.descriptionColumn, others = used();
      others.delete(described);
      const words = rows.map((row) => row[described]?.trim() ?? "").filter(Boolean), said = new Set(words.map((value) => typeDirection(value, kind)));
      if (said.has("in") && said.has("out") && words.every((value) => value.split(/\s+/).length <= 3) && findTypeColumn(rows, headers, others, kind) === described) typeColumn = described;
    }
    const directions = new Set(typeColumn === null ? [] : signed.map((entry) => typeDirection(entry.row[typeColumn], kind)).filter(Boolean));
    if (typeColumn !== null && !mixed && directions.size) {
      // Unsigned amounts: only the type column knows which way each one went.
      base.amountSignConvention = "separate_column";
      base.transactionTypeColumn = typeColumn;
    } else {
      const balance = analysis.columns.find((entry) => entry.fieldType === "balance")?.columnIndex;
      const reading = detectSigns(signed.map(({ row, amount }) => ({
        amount, description: base.descriptionColumn === null ? "" : row[base.descriptionColumn],
        type: typeColumn === null ? null : row[typeColumn],
        balance: balance === undefined ? null : parseMoney(row[balance], decimal)?.value ?? null,
      })), kind);
      base.amountSignConvention = reading.convention;
      signsSure = reading.sure;
    }
  }
  base.statusColumn = detectStatusColumnIndex(data, analysis.hasHeaders, used());
  return { mapping: base, signsSure };
}

/** Good enough to import without asking: a date, some wording, an amount, and a known direction. */
export function mappingIsSure(analysis: CSVAnalysisResult, detected: DetectedMapping) {
  const { mapping } = detected, sure = (index: number | null, least = 0.8) => index !== null && (analysis.columns[index]?.confidence ?? 0) >= least;
  const money = mapping.amountSignConvention === "separate_debit_credit"
    ? mapping.debitColumn !== null && mapping.creditColumn !== null
    : sure(mapping.amountColumn);
  return detected.signsSure && money && sure(mapping.dateColumn) && sure(mapping.descriptionColumn, 0.6);
}
