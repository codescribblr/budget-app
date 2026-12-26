import { parseStatementDate } from "../files/dates";
import { parseMoney } from "../files/money";
import { tablesIn } from "./tables";

/** For an app we have never seen: which column is which, guessed from what is in them and confirmed by a person. */
export interface ColumnChoice {
  header: string[];
  /** The file has no names on top, so the columns are numbered. */
  headless: boolean;
  /** Positions, or -1 for "it isn't in this file". Without a date, the file is a list of planned amounts. */
  date: number; category: number; amount: number; moneyIn: number; payee: number; account: number; memo: number;
}
export type ColumnField = Exclude<keyof ColumnChoice, "header" | "headless">;
export interface ColumnQuestion { file: string; /** A real value from each column, so nobody has to open the file. */ samples: string[]; rows: number; guess: ColumnChoice }

const clean = (text: string | null | undefined) => (text ?? "").replace(/^\uFEFF/, "").replace(/\s+/g, " ").trim();
const isDate = (text: string) => /\d/.test(text) && !/^[-$(]?[\d,]+\.\d{2}\)?$/.test(text) && !!parseStatementDate(text);
const isMoney = (text: string) => /\d/.test(text) && !isDate(text) && !!parseMoney(text);

export async function askColumns(files: File[]): Promise<ColumnQuestion | null> {
  let best: ColumnQuestion | null = null;
  for (const file of files) for (const { name, rows } of await tablesIn(file).catch(() => [])) {
    const question = guess(rows, name);
    if (question && question.rows > (best?.rows ?? 0)) best = question;
  }
  return best;
}
function guess(all: string[][], file: string): ColumnQuestion | null {
  const rows = all.map((row) => row.map(clean)).filter((row) => row.filter(Boolean).length >= 2);
  if (rows.length < 2) return null;
  // Titles and notes above the table are shorter than the table itself.
  const width = Math.max(...rows.slice(0, 40).map((row) => row.length)), body = rows.filter((row) => row.length === width);
  if (body.length < 2 || width > 60) return null;
  const headless = body[0].some((cell) => isDate(cell) || isMoney(cell)), data = headless ? body : body.slice(1), sample = data.slice(0, 200);
  const share = (at: number, test: (text: string) => boolean) => { const filled = sample.map((row) => row[at]).filter(Boolean); return filled.length ? filled.filter(test).length / filled.length : 0; };
  const columns = Array.from({ length: width }, (_, at) => ({ at, date: share(at, isDate), money: share(at, isMoney), full: sample.filter((row) => row[at]).length / sample.length, kinds: new Set(sample.map((row) => row[at].toLowerCase()).filter(Boolean)).size }));
  const date = columns.filter((column) => column.date > 0.7).sort((a, b) => b.full - a.full || a.at - b.at)[0]?.at ?? -1;
  // A running balance sits after the amount. A check number is never written with cents.
  const cents = (at: number) => share(at, (text) => /[.,]\d{2}\)?$/.test(text)), money = columns.filter((column) => column.at !== date && column.money > 0.7).sort((a, b) => cents(b.at) - cents(a.at) || a.at - b.at);
  const amount = money[0]?.at ?? -1, words = columns.filter((column) => column.at !== date && column.date < 0.3 && column.money < 0.3 && column.kinds > 1 && column.full > 0.6);
  // Categories repeat. Store names repeat less.
  const byKinds = [...words].sort((a, b) => a.kinds - b.kinds || a.at - b.at), named = (pattern: RegExp) => headless ? undefined : columns.find((column) => pattern.test(body[0][column.at]) && column.at !== date && column.at !== amount)?.at;
  const category = named(/categor|envelope|bucket|budget|jar|\bfund\b/i) ?? byKinds.find((column) => column.kinds > 2)?.at ?? byKinds[0]?.at ?? -1;
  const payee = named(/payee|merchant|store|vendor|descri|name|where/i) ?? byKinds.filter((column) => column.at !== category).pop()?.at ?? -1;
  const account = named(/account|bank|card/i) ?? -1, memo = named(/note|memo|comment/i) ?? -1;
  const free = (at: number) => [category, payee].includes(at) ? -1 : at;
  if (amount < 0 && !money.length && date < 0) return null;
  return { file, rows: data.length, samples: columns.map(({ at }) => sample.find((row) => row[at])?.[at].slice(0, 60) ?? ""),
    guess: { header: headless ? columns.map(({ at }) => `Column ${at + 1}`) : body[0], headless, date, category, amount, moneyIn: -1, payee: payee === category ? -1 : payee, account: free(account), memo: free(memo) } };
}
export function columnProblem(choice: ColumnChoice): string | null {
  if (choice.category < 0) return "Choose the column with your categories or envelopes.";
  if (choice.amount < 0) return "Choose the column with the amounts.";
  const used = (["date", "category", "amount", "moneyIn", "payee", "account", "memo"] as const).map((field) => choice[field]).filter((at) => at >= 0);
  return new Set(used).size < used.length ? "Two of these use the same column. Choose a different one for each." : null;
}
