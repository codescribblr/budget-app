import { describedDirection, type AccountKind } from "../direction";
import type { FileRecord } from "./accounts";
import { isoDate, parseStatementDate } from "./dates";
import { parseMoney } from "./money";

/**
 * Turns the text of a statement into transactions. A PDF has no table, only words at positions,
 * so columns are found by lining amounts up under their headings.
 */
export interface PdfCell { text: string; left: number; right: number }
export interface PdfLine { cells: PdfCell[]; page: number; /** Distance from the top, when known. */ top?: number }
export interface PdfReading {
  records: FileRecord[];
  kind: AccountKind;
  last4: string | null;
  balance: { amount: number; date: string | null } | null;
  /** Whether the transactions explain the change between the statement's own two balances. Null when it prints none. */
  balanced: boolean | null;
  /** How far off the transactions are from the printed balances, when both are known. */
  gap: number | null;
}

const lineText = (line: PdfLine) => line.cells.map((cell) => cell.text).join("  ");
/** Plain text with wide gaps between columns, one unit per letter. */
export function linesFromText(text: string): PdfLine[] {
  return text.split("\n").flatMap((line) => {
    const cells = [...line.replace(/\t/g, "    ").matchAll(/\S+(?: \S+)*/g)].map((found) => ({ text: found[0], left: found.index, right: found.index + found[0].length }));
    return cells.length ? [{ cells, page: 0 }] : [];
  });
}

const month = "(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?";
const startDate = new RegExp(`^(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?|${month} \\d{1,2}(?:,? \\d{4})?|\\d{1,2} ${month}(?: \\d{4})?)(?![\\d/%.,-]*\\d)\\*?`, "i");
const amountText = "[-+(]?\\s?\\$?\\s?[-+]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)?\\.\\d{2}\\)?(?:\\s?(?:CR|DR)\\b|-)?";
const trailingAmount = new RegExp(`(?:^|(?<=[^\\d.,$(+-]))${amountText}$`, "i");
const wholeAmount = new RegExp(`^${amountText}$`, "i");

const fullDates = new RegExp(`\\d{1,2}/\\d{1,2}/\\d{2,4}|\\d{4}-\\d{2}-\\d{2}|${month} \\d{1,2},? \\d{4}`, "gi");
/** The last day this statement covers, so "12/28" on a January statement lands in the right year. */
export function statementEnd(lines: PdfLine[], today: string): string {
  const dates = (text: string) => [...text.matchAll(fullDates)].flatMap(([found]) => { const date = parseStatementDate(found); return date && date <= `${+today.slice(0, 4) + 1}-12-31` ? [date] : []; });
  for (const line of lines) {
    const text = lineText(line), found = dates(text);
    if (found.length >= 2 && /through|thru|\bto\b|[-–—]|period|cycle/i.test(text) && found[1] >= found[0] && found[1] <= today) return found[1];
  }
  for (const line of lines) {
    const text = lineText(line), found = dates(text);
    if (found.length && /clos|statement|ending|as of/i.test(text) && !/due/i.test(text) && found[0] <= today) return found[0];
  }
  const all = lines.flatMap((line) => dates(lineText(line))).filter((date) => date <= today).sort();
  return all[all.length - 1] ?? today;
}
function rowDate(text: string, end: string): string | null {
  const full = parseStatementDate(text.replace(/\*$/, ""));
  if (full) return full;
  const year = +end.slice(0, 4), plain = text.replace(/\*$/, "").replace(/\.$/, "");
  const at = (which: number) => {
    const numbers = plain.match(/^(\d{1,2})[/-](\d{1,2})$/);
    return numbers ? isoDate(which, +numbers[1], +numbers[2]) : parseStatementDate(`${plain}, ${which}`) ?? parseStatementDate(`${plain} ${which}`);
  };
  const same = at(year);
  // Two weeks of slack: a payment can post just after the closing date that was printed.
  const limit = new Date(Date.parse(end) + 14 * 86_400_000).toISOString().slice(0, 10);
  return same && same <= limit ? same : at(year - 1) ?? same;
}

type Role = "amount" | "in" | "out" | "balance";
interface Column { role: Role; left: number; right: number }
const roleOf = (text: string): Role | null => /\bbalance\b/i.test(text) ? "balance"
  : /\b(?:withdrawals?|debits?|subtractions|money out|paid out|payments? out|charges)\b/i.test(text) && !/\b(?:deposits?|credits?|additions)\b/i.test(text) ? "out"
  : /\b(?:deposits?|credits?|additions|money in|paid in)\b/i.test(text) && !/\b(?:withdrawals?|debits?|subtractions)\b/i.test(text) ? "in"
  : /\bamount\b/i.test(text) ? "amount" : null;
/** Headings are short, have no amounts or dates, and name at least one money column. */
function headingColumns(line: PdfLine): Column[] | null {
  if (line.cells.some((cell) => startDate.test(cell.text) || trailingAmount.test(cell.text) || cell.text.length > 60)) return null;
  // "Date Description Amount" can arrive as one piece of text. Split it, keeping positions in proportion.
  const cells = line.cells.flatMap((cell) => {
    if (!/\b(?:date|description|details)\b/i.test(cell.text) || !roleOf(cell.text) || cell.text.split(" ").length > 9) return [cell];
    const unit = (cell.right - cell.left) / cell.text.length;
    return [...cell.text.matchAll(/ending daily balance|ending balance|running balance|\S+/gi)].map((word) => ({ text: word[0], left: cell.left + word.index * unit, right: cell.left + (word.index + word[0].length) * unit }));
  });
  const columns = cells.flatMap((cell) => { const role = roleOf(cell.text); return role ? [{ role, left: cell.left, right: cell.right }] : []; });
  const named = /\b(?:date|description|details|number|merchant|transaction)\b/i.test(lineText(line));
  return columns.length && (named || columns.length > 1) ? columns : null;
}

const skipSection = /daily (?:ending |ledger |account )?balance|balance summary|summary of checks|checks listed are also|year[- ]to[- ]date|interest charge calculation|interest rate|fee summary|account summary|rewards? summary|payment information|important (?:information|messages)|how to (?:balance|reconcile)|in case of errors|overdraft (?:and|fee) (?:returned|summary)/i;
const inSection = /^(?:\W*)(?:(?:total )?deposits?\b|electronic deposits|atm (?:& |and )?(?:debit card )?deposits|(?:other )?credits\b|additions\b|payments?(?:,| and| &) (?:other )?credits|payments received|payments\b(?! due)|refunds|interest (?:paid|earned)\b|money in\b)/i;
const outSection = /^(?:\W*)(?:withdrawals?\b|(?:other |electronic )?(?:withdrawals|debits)\b|electronic (?:payments|withdrawals)|atm (?:& |and )?debit card withdrawals|checks?(?: paid| cleared|\b)|purchases?\b|standard purchases|(?:other )?fees\b|service fees|interest charged|charges\b|subtractions\b|cash advances|transactions?:? purchases|money out\b|payments?,? transfers|bill payments|card purchases)/i;
const notTransaction = /^(?:the )?(?:beginning|opening|ending|closing|previous|prior|starting|new|current|average|minimum)\s+(?:\w+\s+)?(?:balance|payment)|balance (?:brought |carried )?forward|^total\b.{0,30}\b(?:deposits?|withdrawals?|fees|interest|purchases|payments|credits|debits|checks|charges|for (?:this|the) period|additions|subtractions)|^sub-?total/i;

/** A heading for a group of transactions, such as "Withdrawals and other debits". */
function sectionOf(line: PdfLine): "in" | "out" | "checks" | "skip" | null {
  const text = lineText(line);
  if (text.length > 110 || startDate.test(text)) return null;
  if (skipSection.test(text)) return "skip";
  if (line.cells.some((cell) => trailingAmount.test(cell.text)) || line.cells.length > 3) return null;
  if (/^\W*checks?(?: paid| cleared)?\b/i.test(text) && text.length < 60) return "checks";
  return outSection.test(text) ? "out" : inSection.test(text) ? "in" : null;
}

interface Draft { date: string; words: string; sign: number; value: number; said: "in" | "out" | null; section: string | null; balance: number | null; check?: string; left: number; page: number; top?: number; extra: number; doubt?: string; /** Under column headings, so it should have had an amount. */ inTable?: boolean; line: number }

export function readStatementLines(lines: PdfLine[], today: string): PdfReading {
  const whole = lines.map(lineText).join("\n"), end = statementEnd(lines, today), kind = statementKind(whole);
  const drafts: Draft[] = [];
  let columns: Column[] = [], columnsAt = -9, section: ReturnType<typeof sectionOf> = null, open: Draft | null = null;

  lines.forEach((line, index) => {
    const headings = headingColumns(line);
    if (headings) {
      // Headings are often stacked on two or three lines: "Deposits/" above "Additions".
      columns = index - columnsAt <= 2 ? [...columns, ...headings.filter((next) => !columns.some((column) => next.left < column.right && next.right > column.left))] : headings;
      columnsAt = index;
      const group = sectionOf(line);
      if (group && line.cells.length === 1) section = group;
      else if (section === "skip" && /\bdate\b/i.test(lineText(line)) && /description|transaction|details/i.test(lineText(line))) section = null;
      open = null;
      return;
    }
    const group = sectionOf(line);
    if (group) { section = group; open = null; return; }

    if (section === "checks") {
      const found = checksIn(line, end);
      if (found.length) { drafts.push(...found.map((check) => ({ ...check, section, balance: null, said: "out" as const, left: 0, page: line.page, top: line.top, extra: 9, line: index }))); return; }
    }
    if (section === "skip") return;
    const row = splitRow(line, end);
    if (row) {
      open = null;
      if (!row.words && !row.money.length) return;
      if (notTransaction.test(row.words)) return;
      const draft: Draft = { date: row.date, words: row.words, value: 0, sign: 1, said: null, section, balance: null, left: row.left, page: line.page, top: line.top, extra: 0, inTable: columns.length > 0, line: index };
      if (row.money.length) placeMoney(draft, row.money, columns);
      open = draft;
      drafts.push(draft);
      return;
    }
    if (!open || !continues(open, line, lines[index - 1])) { open = null; return; }
    // More of the same transaction. Its amount is sometimes on the last line rather than the first.
    const { words, money } = splitMoney(line.cells);
    if (money.length && open.value) { open = null; return; }
    if (money.length) placeMoney(open, money, columns);
    if (words && open.extra < 2 && !notTransaction.test(words) && open.words.length + words.length < 160) { open.words = `${open.words} ${words}`.trim(); open.extra++; }
    open.top = line.top;
  });

  // A dated line among the transactions with no amount is a row we could not read, not decoration.
  const found = drafts.filter((draft, index) => draft.words.length > 1 && (draft.value || (draft.inTable && draft.words.length < 90 && drafts.some((other, at) => other.value && Math.abs(at - index) <= 1 && Math.abs(other.line - draft.line) <= 4))));
  const before = printedBalance(lines, /\b(?:beginning|opening|previous|prior|starting)\s+(?:\w+\s+)?balance\b/i), after = printedBalance(lines, /\b(?:ending|closing|new)\s+(?:\w+\s+)?balance\b/i);
  const read = (useSections: boolean) => {
    const settled = found.map((draft) => ({ ...draft, section: useSections ? draft.section : null }));
    settleDirections(settled, kind);
    const records: FileRecord[] = settled.map((draft) => ({ date: draft.date, amount: !draft.value ? "" : draft.said === "out" ? -draft.value : draft.value, description: draft.words.replace(/\s+/g, " ").replace(/^(\d{2,8}) checks?$/i, "CHECK $1").trim(), check: draft.check, doubt: draft.doubt }));
    const change = records.reduce((sum, record) => sum + Math.round(Number(record.amount) * 100), 0) * (kind === "card" ? -1 : 1);
    return { records, gap: before.length === 1 && after.length === 1 && records.length ? Math.round(after[0] * 100) - Math.round(before[0] * 100) - change : null };
  };
  // Headings usually say which way money went. If that doesn't add up to the printed balances but the plain signs do, trust the signs.
  let { records, gap } = read(true);
  if (gap) { const signsOnly = read(false); if (signsOnly.gap === 0) ({ records, gap } = signsOnly); }
  return {
    records, kind, gap: gap === null ? null : gap / 100, last4: accountEnding(whole),
    balance: after.length === 1 ? { amount: after[0], date: end } : null,
    balanced: gap === null ? null : gap === 0,
  };
}

function accountEnding(text: string) {
  for (const [, number] of text.matchAll(/(?:account|card|acct)[^\n]{0,40}?(?:ending (?:in )?|number:?\s*|#:?\s*)((?:[\dXx*•.-]+ ?)+)/gi)) {
    const last4 = number.replace(/[^\dXx*•]/g, "").match(/\d{4}$/);
    if (last4) return last4[0];
  }
  return null;
}
function statementKind(text: string): AccountKind {
  if (/^(?:checking|savings|deposit) account\b|^(?:checking|savings|bank) statement\b/im.test(text) && !/^(?:credit card|cardmember|card account)\b/im.test(text)) return "bank";
  const count = (words: RegExp) => new Set([...text.matchAll(words)].map((found) => found[0].toLowerCase().replace(/\s+/g, " "))).size;
  const card = count(/minimum (?:payment|amount) due|credit (?:limit|line|access line|card)|payment due date|cash advances?|cardmember|annual percentage rate|available credit|previous balance|new balance|trans(?:action)?\.? date|standard purchases/gi);
  const bank = count(/checking|savings|beginning balance|ending balance|opening balance|direct deposit|overdraft|withdrawals?|deposits?|routing|checks? paid|\bdebit\s+credit\b|\bcredit\s+debit\b|daily balance/gi);
  return card === bank ? null : card > bank ? "card" : "bank";
}

function splitMoney(cells: PdfCell[]) {
  const rest = [...cells], money: (PdfCell & { value: number; direction: "in" | "out" | null })[] = [];
  while (rest.length) {
    const last = rest[rest.length - 1], dash = /^[-+$]$/.test(last.text);
    if (dash && money.length) { if (last.text === "-") money[0].value = -Math.abs(money[0].value); rest.pop(); continue; }
    if (!wholeAmount.test(last.text)) {
      // The amount can touch the words before it, as in "SPRINGFIELD SC$5.30".
      const joined = last.text.match(trailingAmount), read = joined && parseMoney(joined[0]);
      if (!joined || !read || money.length > 1) break;
      const words = last.text.slice(0, joined.index).trim();
      if (money.length && !/\s/.test(last.text)) break;
      const width = (last.right - last.left) * (joined[0].length / last.text.length);
      money.unshift({ ...last, left: last.right - width, value: read.value, direction: read.direction });
      rest[rest.length - 1] = { ...last, text: words, right: last.right - width };
      if (words) break;
      rest.pop();
      continue;
    }
    const read = parseMoney(last.text);
    if (!read) break;
    money.unshift({ ...last, value: read.value, direction: read.direction });
    rest.pop();
  }
  return { words: rest.map((cell) => cell.text).join(" ").trim(), money, rest };
}

function splitRow(line: PdfLine, end: string) {
  const first = line.cells[0], text = first.text, found = text.match(startDate);
  // A short reference or bullet can sit before the date.
  if (!found) return line.cells.length > 2 && text.length < 12 && startDate.test(line.cells[1].text) && !wholeAmount.test(text) ? withDate({ ...line, cells: line.cells.slice(1) }, end) : null;
  return withDate(line, end);
}
function withDate(line: PdfLine, end: string) {
  let cells = line.cells, date: string | null = null, left = 0;
  // Cards print the day it happened and then the day it posted. The posting date matches other downloads.
  for (let count = 0; count < 2 && cells.length; count++) {
    const found = cells[0].text.match(startDate), read = found && rowDate(found[0], end);
    if (!found || !read) break;
    // "11/01 Card Purchase 10/31" names two dates, but only one is a column.
    const after = cells[0].text.slice(found[0].length), width = cells[0].right - cells[0].left;
    if (/^\s*(?:-|–|to\b|through\b|thru\b)\s*\w*\s*\d/i.test(after)) return null;
    date = read;
    const used = width * ((found[0].length + (after.length - after.trimStart().length)) / cells[0].text.length);
    cells = after.trim() ? [{ text: after.trim(), left: cells[0].left + used, right: cells[0].right }, ...cells.slice(1)] : cells.slice(1);
  }
  if (!date) return null;
  left = cells[0]?.left ?? 0;
  const { words, money } = splitMoney(cells);
  return { date, words, money, left };
}

function placeMoney(draft: Draft, money: ReturnType<typeof splitMoney>["money"], columns: Column[]) {
  const assigned: { role: Role; entry: (typeof money)[number] }[] = [];
  if (columns.length && money.length === columns.length) money.forEach((entry, index) => assigned.push({ role: [...columns].sort((a, b) => a.left - b.left)[index].role, entry }));
  else if (columns.length) for (const entry of money) {
    // Amounts line up on the right. Fall back to the middle for centered headings.
    const distance = (column: Column) => Math.min(Math.abs(column.right - entry.right), Math.abs((column.left + column.right - entry.left - entry.right) / 2));
    const nearest = columns.reduce((a, b) => distance(b) < distance(a) ? b : a);
    assigned.push({ role: nearest.role, entry });
  } else money.forEach((entry, index) => assigned.push({ role: money.length > 1 && index === money.length - 1 ? "balance" : "amount", entry }));
  // A lone amount is the transaction, even if it sits closest to the balance heading.
  if (assigned.length === 1 && assigned[0].role === "balance" && !columns.some((column) => column.role === "in" || column.role === "out")) assigned[0].role = "amount";
  for (const { role, entry } of assigned) {
    if (role === "balance") { draft.balance = entry.value; continue; }
    if (!entry.value || draft.value) continue;
    draft.value = Math.abs(entry.value); draft.sign = Math.sign(entry.value);
    draft.said = entry.direction ?? (role === "in" ? "in" : role === "out" ? "out" : null);
  }
}

const checkEntry = new RegExp(`(?:^|\\s)#?(\\d{2,8})\\s*[*^]*\\s+(\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?)\\s+(?:\\d{1,2}[/-]\\d{1,2}\\s+)?(-?\\$?[\\d,]*\\.\\d{2}-?)`, "g");
const checkByDate = new RegExp(`(?:^|\\s)(\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?)\\s+#?(\\d{2,8})\\s*[*^]*\\s+(-?\\$?[\\d,]*\\.\\d{2}-?)`, "g");
/** Checks are printed two or three to a line: number, date, amount, or with the date first. */
function checksIn(line: PdfLine, end: string) {
  const text = lineText(line), byNumber = [...text.matchAll(checkEntry)].map(([, number, day, amount]) => [number, day, amount]);
  const found = byNumber.length ? byNumber : [...text.matchAll(checkByDate)].map(([, day, number, amount]) => [number, day, amount]);
  return found.flatMap(([number, day, amount]) => {
    const date = rowDate(day, end), value = Math.abs(parseMoney(amount)?.value ?? 0);
    return date && value ? [{ date, words: `CHECK ${number.replace(/^0+/, "")}`, check: number.replace(/^0+/, ""), value, sign: 1 }] : [];
  });
}

function continues(open: Draft, line: PdfLine, before: PdfLine | undefined) {
  if (line.page !== open.page || /\bpage \d+|\bcontinued\b|customer service|www\.|member fdic/i.test(lineText(line))) return false;
  const first = line.cells[0], unit = (first.right - first.left) / Math.max(1, first.text.length);
  if (Math.abs(first.left - open.left) > unit * 6) return false;
  return line.top === undefined || open.top === undefined || before === undefined || line.top - open.top < 22;
}

/** Fill in every direction the statement did not state outright, and note the ones that took a guess. */
function settleDirections(drafts: Draft[], kind: AccountKind) {
  const cents = (value: number) => Math.round(value * 100), signed = drafts.some((draft) => draft.sign < 0 && !draft.said);
  drafts.forEach((draft, index) => {
    if (draft.said) return;
    const before = drafts[index - 1]?.balance, after = draft.balance;
    if (before != null && after != null && kind !== "card") {
      const change = cents(after) - cents(before);
      if (Math.abs(change) === cents(draft.value)) { draft.said = change > 0 ? "in" : "out"; return; }
    }
    if (kind === "card") { draft.said = draft.sign < 0 || draft.section === "in" ? "in" : "out"; return; }
    if (draft.sign < 0) { draft.said = kind === "bank" || draft.section !== "in" ? "out" : "in"; return; }
    if (draft.section) { draft.said = draft.section === "in" ? "in" : "out"; return; }
    if (signed) { draft.said = "in"; return; }
    draft.said = describedDirection(draft.words);
    if (!draft.said) { draft.said = "out"; draft.doubt = "The statement doesn’t say whether this was money in or out. We assumed money out."; }
  });
}

function printedBalance(lines: PdfLine[], words: RegExp) {
  const values = new Set<number>();
  for (const line of lines) {
    const at = line.cells.findIndex((cell) => words.test(cell.text));
    if (at < 0 || /average|minimum|daily/i.test(line.cells[at].text)) continue;
    const { money } = splitMoney(line.cells.slice(at));
    if (money.length === 1) values.add(money[0].value);
  }
  return [...values];
}
