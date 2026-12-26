import Papa from "papaparse";
import { parseStatementDate } from "./dates";
import { parseMoney } from "./money";

const blank = (cell: string | null | undefined) => !cell || !cell.trim();
const looksLikeRow = (row: string[]) => {
  const date = row.findIndex((cell) => parseStatementDate(cell) !== null);
  return date >= 0 && row.some((cell, index) => index !== date && parseStatementDate(cell) === null && parseMoney(cell) !== null);
};
const headerWords = {
  date: /\b(date|posted|datetime|day|fecha|datum)\b/i,
  money: /\b(amount|amt|debits?|credits?|withdrawals?|deposits?|money (?:in|out)|paid (?:in|out)|inflow|outflow|charges?|payments?|total|value|monto|betrag)\b/i,
  text: /\b(description|payee|merchant|memo|name|details?|narrative|note|reference|vendor)\b/i,
};
/** Column names are short labels. A sentence such as "Beginning balance as of 11/01" is not one. */
function looksLikeHeader(row: string[]) {
  const cells = row.filter((cell) => !blank(cell));
  if (cells.length < 2 || cells.some((cell) => parseStatementDate(cell) !== null || /^[^A-Za-z]*\d[\d,.]*\d$/.test(cell.trim()) || cell.trim().length > 60)) return false;
  const has = (words: RegExp) => cells.some((cell) => words.test(cell.replace(/_/g, " ")));
  return has(headerWords.date) && (has(headerWords.money) || has(headerWords.text));
}

/**
 * Drop everything a bank prints above the real table: account names, date ranges, opening
 * balances. Cells are never changed, because duplicate checks depend on the original row.
 */
export function trimTable(input: string[][]): string[][] {
  const rows = input.filter((row) => row.some((cell) => !blank(cell)));
  const search = Math.min(rows.length, 60);
  for (let index = 0; index < search; index++) {
    if (looksLikeHeader(rows[index]) && rows.slice(index + 1, index + 12).some(looksLikeRow)) return rows.slice(index);
  }
  // No recognizable names. Keep one label row above the first transaction when it has the same shape.
  const first = rows.findIndex(looksLikeRow);
  if (first <= 0) return rows;
  const filled = (row: string[]) => row.filter((cell) => !blank(cell)).length;
  const above = rows[first - 1];
  return rows.slice(filled(above) >= 3 && filled(above) >= filled(rows[first]) - 2 && !above.some((cell) => parseMoney(cell) !== null) ? first - 1 : first);
}
/** How much of this reads as transactions. Used to choose between delimiters and between sheets. */
export const tableScore = (rows: string[][]) => rows.reduce((sum, row) => sum + (looksLikeRow(row) ? 1 : 0), 0);

function parseLines(text: string, delimiter: string) {
  const result = Papa.parse<string[]>(text, { delimiter });
  // One unmatched quote would otherwise swallow the rest of the file into a single cell.
  if (!result.errors.some((error) => error.code === "MissingQuotes")) return result.data;
  return text.split(/\r\n|\r|\n/).map((line) => {
    const one = Papa.parse<string[]>(line, { delimiter });
    return one.errors.some((error) => error.type === "Quotes") ? line.split(delimiter) : one.data[0] ?? [];
  });
}

/** Comma, tab, semicolon or pipe: whichever turns the most lines into transactions. */
export function readDelimited(text: string): string[][] {
  const hint = text.match(/^sep=(.)\r?\n/i);
  const body = hint ? text.slice(hint[0].length) : text;
  const sample = body.split(/\r\n|\r|\n/).slice(0, 80).join("\n");
  const best = (hint ? [hint[1]] : [",", "\t", ";", "|"]).map((delimiter) => ({ delimiter, score: tableScore(parseLines(sample, delimiter)) }))
    .reduce((a, b) => b.score > a.score ? b : a);
  return best.score || hint ? parseLines(body, best.delimiter) : Papa.parse<string[]>(body).data;
}
