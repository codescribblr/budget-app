import { extractMerchant, generateTransactionHash, resolveStatusColumnIndex, shouldExcludeTransactionByStatus } from "../csv-parser-helpers";
import type { ParsedTransaction } from "../import-types";
import type { ColumnMapping } from "../mapping-templates";
import { describedDirection, typeDirection, type Direction } from "./direction";
import { accountHeadings } from "./files/accounts";
import { dateOrder, parseStatementDate } from "./files/dates";
import { livelyColumns, livelyDescription, livelyStanding } from "./files/lively";
import { commaDecimals, parseMoney } from "./files/money";
import { nearestYear, repairAmount, repairDate, type DateRepair } from "./files/repair";
import { originalText, type IssueEntry, type RowFixes, type RowIssue } from "./issues";

export interface ReadRowsOptions {
  /** Rows a person already confirmed, by position. Nothing about them is questioned again. */
  accepted?: Iterable<number>;
  /** Extra things to confirm about a row, by position. */
  doubts?: Record<number, string>;
  today?: string;
}
/** Why a row was left out when the bank has not posted it yet. */
export const STILL_PENDING = "Still pending at your bank";
export interface RowReading { transactions: ParsedTransaction[]; issues: RowIssue[]; /** Problems with the file as a whole. */ warnings: string[] }

const localToday = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; };
const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const sameMoney = (a: number, b: number) => Math.abs(a - b) < 0.006;
const cell = (row: string[], index: number | null) => (index === null ? "" : row[index] ?? "");
const openingLine = /^(?:beginning|opening|ending|closing|previous|starting)\s+(?:ledger |available |account )?balance\b/i;
const totalLine = /^(?:sub-?|grand )?totals?(?:\s*[:=]|\s*$|\s+(?:debits?|credits?|deposits?|withdrawals?|for|of|amount|purchases|payments|fees|spent|income|expenses?|transactions?)\b)|^(?:current|available|average|statement|daily|ledger)\s+(?:\w+\s+)?balance\b|^balance\s*:?$/i;
/** Something that happens all the way down a file is its layout, not a mistake in it. */
const isLayout = (count: number, total: number) => count >= 3 && count / total >= 0.15;

const dateNotes: Record<DateRepair, (text: string) => string> = {
  letters: (text) => `The date “${text}” has a letter where a number belongs.`,
  "no-year": (text) => `The date “${text}” has no year, so we used the nearest one.`,
  "bad-year": (text) => `The year in “${text}” looks wrong, so we used the nearest one.`,
  serial: (text) => `The date was saved as the number ${text}, which is how Excel stores dates.`,
  timestamp: (text) => `The date was saved as the computer time ${text}.`,
  joined: (text) => `The date “${text}” has no separators.`,
  "extra-text": (text) => `We picked the date out of “${text}”.`,
};

/** Lively's columns, when the description is read from one of the two that make it up. */
function livelyLayout(data: string[][], mapping: ColumnMapping) {
  const lively = mapping.hasHeaders ? livelyColumns(data[0]) : null;
  return lively && (mapping.descriptionColumn === lively.name || mapping.descriptionColumn === lively.detail) ? lively : null;
}

/** Settle whole-column questions first: which day/month order, which decimal mark, which sign is normal. */
function columnFacts(data: string[][], mapping: ColumnMapping) {
  const width = data[0]?.length ?? 0;
  const rows = data.map((raw, at) => ({ raw, at })).slice(mapping.hasHeaders ? 1 : 0)
    .filter(({ raw }) => raw?.some((value) => value?.trim())).map(({ raw, at }) => ({ raw, at, row: rejoinSplitDescription(raw, mapping, width) }));
  const order = (mapping.dateColumn !== null && dateOrder(rows.map(({ row }) => cell(row, mapping.dateColumn)))) || (mapping.dateFormat === "dmy" ? "dmy" as const : undefined);
  const decimal = commaDecimals(rows.flatMap(({ row }) => [mapping.amountColumn, mapping.debitColumn, mapping.creditColumn].map((index) => cell(row, index))));
  // Banks write a withdrawal as 45.20 or as -45.20. Whichever is normal for the column, the opposite is a reversal.
  const usual = (index: number | null) => {
    const signs = rows.map(({ row }) => Math.sign(parseMoney(cell(row, index), decimal)?.value ?? 0));
    return signs.filter((sign) => sign < 0).length > signs.filter((sign) => sign > 0).length ? -1 : 1;
  };
  const split = mapping.amountSignConvention === "separate_debit_credit" || (mapping.amountColumn === null && mapping.amountSignConvention !== "separate_column");
  return { rows, order, decimal, split, debitSign: usual(mapping.debitColumn), creditSign: usual(mapping.creditColumn) };
}

interface Draft {
  at: number; raw: string[]; row: string[]; description: string; dateText: string; date: string | null;
  /** Positive is money in. Null when the file's amount cannot be read. */
  moved: number | null; amountText: string; unknownWay: boolean; bothWays: boolean; balance: number | null;
}

/**
 * Turn a table into transactions. Whatever a row's trouble is, it is worked out from the rest of
 * the file when that is safe, and listed for the person either way.
 */
export function readRows(data: string[][], mapping: ColumnMapping, options: ReadRowsOptions = {}): RowReading {
  const convention = mapping.amountSignConvention || "positive_is_expense";
  if (convention !== "separate_debit_credit" && mapping.amountColumn === null && mapping.debitColumn === null && mapping.creditColumn === null) throw new Error("Amount column must be mapped");
  const today = options.today ?? localToday(), latest = addDays(today, 3), accepted = new Set(options.accepted ?? []);
  const facts = columnFacts(data, mapping), { rows, order, decimal, split } = facts, status = resolveStatusColumnIndex(data, mapping);
  const heading = mapping.hasHeaders ? JSON.stringify(data[0]) : null, lively = livelyLayout(data, mapping);
  const typeRows = convention === "separate_column" ? rows.map(({ row }) => ({ amount: parseMoney(cell(row, mapping.amountColumn), decimal)?.value ?? 0, type: cell(row, mapping.transactionTypeColumn) })) : [];
  const typeSign = signOfSpending(typeRows), unsigned = !typeRows.some((entry) => entry.amount < 0);
  const balanceColumn = findRunningBalance(rows.map(({ row }) => row), mapping, decimal);

  const drafts: Draft[] = rows.map(({ raw, at, row }) => {
    const draft: Draft = { at, raw, row, description: lively ? livelyDescription(row[lively.name], row[lively.detail]) : cell(row, mapping.descriptionColumn).trim(), dateText: cell(row, mapping.dateColumn).trim(), date: null, moved: null, amountText: "", unknownWay: false, bothWays: false,
      balance: balanceColumn === null ? null : parseMoney(cell(row, balanceColumn), decimal)?.value ?? null };
    draft.date = mapping.dateColumn === null ? null : parseStatementDate(draft.dateText, order);
    if (split) {
      const debit = parseMoney(cell(row, mapping.debitColumn), decimal), credit = parseMoney(cell(row, mapping.creditColumn), decimal);
      draft.amountText = [cell(row, mapping.debitColumn), cell(row, mapping.creditColumn)].map((text) => text.trim()).filter((text) => !blankAmount(text)).join(" / ");
      const out = (debit?.value ?? 0) * facts.debitSign, into = (credit?.value ?? 0) * facts.creditSign;
      draft.bothWays = !!out && !!into;
      if (debit || credit) draft.moved = out ? -out : into;
      // One side reads as zero while the other side is unreadable: the unreadable one matters.
      if (!draft.moved && [mapping.debitColumn, mapping.creditColumn].some((index) => { const text = cell(row, index).trim(); return !blankAmount(text) && !parseMoney(text, decimal); })) draft.moved = null;
    } else {
      const text = cell(row, mapping.amountColumn).trim(), read = parseMoney(text, decimal);
      draft.amountText = blankAmount(text) ? "" : text;
      if (read) draft.moved = direct(read.value, read.direction, row, draft);
      else if (/^(?:[$€£]\s*)?[-–—]+$/.test(text)) draft.moved = 0;
    }
    return draft;
  });
  function direct(value: number, stated: Direction | null, row: string[], draft: Draft): number {
    if (stated) return stated === "in" ? Math.abs(value) : -Math.abs(value);
    if (convention === "separate_column") {
      const said = typeDirection(cell(row, mapping.transactionTypeColumn)) ?? (unsigned ? describedDirection(draft.description) : null);
      if (said) return said === "in" ? Math.abs(value) : -Math.abs(value);
      draft.unknownWay = unsigned && !!value;
      return -value * typeSign;
    }
    return convention === "positive_is_income" ? value : -value;
  }

  const running = followBalance(drafts);
  const sane = (date: string | null) => !!date && date >= "1980-01-01" && date <= latest;
  /** The closest dated row above, or below when there is none. */
  const near = (index: number) => {
    for (let at = index - 1; at >= 0; at--) if (sane(drafts[at].date)) return drafts[at].date;
    for (let at = index + 1; at < drafts.length; at++) if (sane(drafts[at].date)) return drafts[at].date;
    return null;
  };
  const undated = drafts.filter((draft) => !draft.dateText && draft.moved && draft.description && !isTotal(draft));
  const repairs = drafts.map((draft, index) => draft.dateText && !draft.date ? repairDate(draft.dateText, { order, near: near(index), today }) : null);
  const repairCount = (how: DateRepair) => repairs.filter((repair) => repair?.how === how).length;

  const issues: RowIssue[] = [], transactions: ParsedTransaction[] = [], seen = new Map<string, number>();
  drafts.forEach((draft, index) => {
    const { at, raw, row } = draft, sure = accepted.has(at), original = originalText(raw), id = `row-${at}`;
    const leave = (message: string) => { issues.push({ id, kind: "left", message, original, row: at, entry: null, include: false }); };
    const checks: string[] = [], fixes: string[] = [];

    if (heading === JSON.stringify(raw)) return leave("Repeated column names");
    if (status !== null && shouldExcludeTransactionByStatus(row[status]) === true) {
      if (!draft.moved && !draft.amountText) return leave("No amount");
      return leave(/pend|process|hold|temp|author/i.test(row[status] ?? "") ? STILL_PENDING : "Declined or cancelled");
    }
    const standing = lively && livelyStanding(row[lively.name], row[lively.type]);
    if (standing) return leave(standing === "pending" ? STILL_PENDING : "Declined or cancelled");
    if (/^(?:pending|processing|scheduled)\b/i.test(draft.dateText) || (!sure && /^pending\s*[-:*]/i.test(draft.description))) return leave(STILL_PENDING);
    if (!sure && (openingLine.test(draft.description) || (isTotal(draft) && (!draft.date || !draft.amountText)))) return leave("A balance or total, not a transaction");
    if (draft.moved === 0 && draft.amountText) return leave("The amount is zero");

    let moved = draft.moved;
    const expected = running.expected(index);
    if (!moved) {
      moved = null;
      if (!draft.amountText) {
        if (!draft.dateText || !draft.description) return leave("No date or amount");
        if (expected !== null && sameMoney(expected, 0)) return leave("No amount, and the balance didn’t change");
        if (expected) { moved = expected; checks.push("The amount was blank. We worked it out from the running balance."); }
        else fixes.push("There’s no amount on this row.");
      } else {
        const repaired = repairAmount(draft.amountText.split(" / ")[0], decimal);
        if (repaired) {
          const outSide = split && !blankAmount(cell(row, mapping.debitColumn));
          moved = split ? (outSide ? -Math.abs(repaired) : Math.abs(repaired)) : direct(repaired, null, row, draft);
          checks.push(`The amount was written as “${draft.amountText}”.`);
        } else if (expected) { moved = expected; checks.push(`We couldn’t read “${draft.amountText}” as an amount, so we worked it out from the running balance.`); }
        else fixes.push(/^#+$/.test(draft.amountText) ? "The file has ##### instead of an amount. Excel does that when a column is too narrow." : `We couldn’t read “${draft.amountText}” as an amount.`);
      }
    }
    if (moved && draft.unknownWay && !sure) {
      if (expected && sameMoney(Math.abs(expected), Math.abs(moved))) moved = expected;
      else checks.push("The file doesn’t say whether this was money in or out. We assumed money out.");
    }
    if (draft.bothWays && !sure) checks.push("This row has an amount under both money in and money out. We used money out.");

    let date = draft.date;
    if (!date) {
      if (!draft.dateText) {
        date = near(index);
        if (!(date && isLayout(undated.length, drafts.length))) fixes.push(date ? "There’s no date on this row. We filled in the one next to it." : "There’s no date on this row.");
      } else {
        const repair = repairs[index];
        date = repair?.date ?? null;
        if (repair) { if (repair.how === "letters" || !isLayout(repairCount(repair.how), drafts.length)) checks.push(dateNotes[repair.how](draft.dateText)); }
        else { date = near(index); fixes.push(`“${draft.dateText}” isn’t a date we can read.${date ? " We filled in the one next to it." : ""}`); }
      }
    } else if (!sure) {
      const close = near(index), better = close ? nearestYear(+date.slice(5, 7), +date.slice(8, 10), close, today) : null;
      const gap = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
      if (!sane(date)) {
        if (better && close && gap(better, close) < 60) { checks.push(dateNotes["bad-year"](draft.dateText)); date = better; }
        else fixes.push(date > latest ? "That date hasn’t happened yet." : "That date is too long ago to be right.");
      } else if (close && better && better !== date && gap(date, close) > 300 && gap(better, close) < 45 && loneYear(drafts, index)) {
        checks.push(dateNotes["bad-year"](draft.dateText)); date = better;
      }
    }
    if (options.doubts?.[at] && !sure) checks.push(options.doubts[at]);
    if (moved && Math.abs(moved) >= 1_000_000 && !sure) fixes.push("That’s an unusually large amount. It may be an account number.");
    // Nothing on the row says it was a transaction, so do not ask about it.
    if (fixes.length && !draft.description && (!draft.dateText || !draft.amountText)) return leave("No description, and part of the row is missing");

    const amount = moved === null ? null : Math.round(Math.abs(moved) * 100) / 100, description = draft.description || describeWithoutText(row, mapping);
    if (amount === 0) return leave("The amount is zero");
    const entry: IssueEntry = { date: date ?? "", description, amount, direction: moved === null ? describedDirection(description) ?? "out" : moved > 0 ? "in" : "out" };
    if (fixes.length) { issues.push({ id, kind: "fix", message: [...fixes, ...checks].join(" "), original, row: at, entry, include: false }); return; }

    const originalData = JSON.stringify(raw), times = (seen.get(originalData) ?? 0) + 1;
    seen.set(originalData, times);
    let include = true;
    if (times > 1 && !sure) {
      // Two coffees can look identical. Two rows that also leave the same balance cannot both be real.
      if (draft.balance !== null) { include = false; checks.push("This exact row, balance included, is in the file more than once. We kept one."); }
      else checks.push("This exact row is in the file more than once. Leave it out if it only happened once.");
    }
    if (checks.length) issues.push({ id, kind: "check", message: checks.join(" "), original, row: at, entry, include });
    if (!include) return;
    transactions.push({
      id: `temp-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`, date: entry.date, description, merchant: extractMerchant(description), amount: Math.abs(moved!),
      transaction_type: moved! < 0 ? "expense" : "income", originalData,
      // The bank listed the same row twice and both count. Number the repeats to keep both.
      hash: generateTransactionHash(entry.date, description, Math.abs(moved!), times > 1 ? `${originalData}#${times}` : originalData),
      isDuplicate: false, status: "pending", splits: [],
    });
  });
  return { transactions, issues, warnings: running.warnings };
}

const blankAmount = (text: string) => !text.trim() || /^(?:n\/?a|null|none|nil)$/i.test(text.trim());
const isTotal = (draft: Draft) => totalLine.test(draft.description) || openingLine.test(draft.description) || (!draft.date && draft.row.some((value) => totalLine.test(value?.trim() ?? "")));
/** The rows on both sides agree with each other and not with this one. */
function loneYear(drafts: Draft[], index: number) {
  const before = drafts[index - 1]?.date, after = drafts[index + 1]?.date;
  return !!before && !!after && Math.abs(Date.parse(before) - Date.parse(after)) / 86_400_000 < 60;
}

function findRunningBalance(rows: string[][], mapping: ColumnMapping, decimal: ReturnType<typeof commaDecimals>): number | null {
  const used = new Set([mapping.dateColumn, mapping.amountColumn, mapping.descriptionColumn, mapping.debitColumn, mapping.creditColumn, mapping.transactionTypeColumn, mapping.statusColumn]);
  if (rows.length < 4) return null;
  let best: { index: number; score: number } | null = null;
  const amounts = rows.map((row) => mapping.amountColumn !== null ? parseMoney(cell(row, mapping.amountColumn), decimal)?.value ?? null
    : (parseMoney(cell(row, mapping.creditColumn), decimal)?.value ?? 0) || (parseMoney(cell(row, mapping.debitColumn), decimal)?.value ?? 0) || null);
  for (let index = 0; index < (rows[0]?.length ?? 0); index++) {
    if (used.has(index)) continue;
    const values = rows.map((row) => parseMoney(cell(row, index), decimal)?.value ?? null);
    let steps = 0, fits = 0;
    for (let at = 1; at < rows.length; at++) {
      const before = values[at - 1], now = values[at];
      if (before === null || now === null) continue;
      steps++;
      const change = Math.abs(now - before);
      if ([amounts[at], amounts[at - 1]].some((amount) => amount && sameMoney(change, Math.abs(amount)))) fits++;
    }
    if (steps >= 3 && fits / steps >= 0.7 && (!best || fits / steps > best.score)) best = { index, score: fits / steps };
  }
  return best?.index ?? null;
}

/** A running balance is a second record of every amount. It can fill in a gap, and it shows when a row is missing. */
function followBalance(drafts: Draft[]) {
  const none = { expected: (_: number): number | null => null, warnings: [] as string[] };
  let best: { step: 1 | -1; sign: 1 | -1; fits: number; steps: number } | null = null;
  const change = (index: number, step: 1 | -1) => {
    const now = drafts[index]?.balance, before = drafts[index - step]?.balance;
    return now == null || before == null ? null : now - before;
  };
  for (const step of [1, -1] as const) for (const sign of [1, -1] as const) {
    let fits = 0, steps = 0;
    drafts.forEach((draft, index) => {
      const moved = change(index, step);
      if (moved === null || !draft.moved || draft.unknownWay) return;
      steps++;
      if (sameMoney(moved * sign, draft.moved)) fits++;
    });
    if (steps >= 3 && fits / steps >= 0.7 && (!best || fits > best.fits)) best = { step, sign, fits, steps };
  }
  if (!best) return none;
  const { step, sign, fits, steps } = best;
  const expected = (index: number) => { const moved = change(index, step); return moved === null ? null : Math.round(moved * sign * 100) / 100; };
  // A few gaps in a balance that otherwise adds up. Many gaps mean the file is sorted some other way.
  const breaks = steps - fits <= Math.max(2, steps * 0.05) ? drafts.filter((draft, index) => { const moved = expected(index); return moved !== null && !!draft.moved && !draft.unknownWay && !sameMoney(moved, draft.moved) && draft.date; }) : [];
  return { expected, warnings: breaks.slice(0, 3).map((draft) => `The running balance doesn’t add up at “${(draft.description || "a row").slice(0, 40)}” on ${readableDate(draft.date!)}. A transaction may be missing from the file.`) };
}
export const readableDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** For rows whose type is unclear, follow the sign the clear rows use. Otherwise positive is spending. */
function signOfSpending(rows: { amount: number; type: string }[]): 1 | -1 {
  let score = 0;
  for (const { amount, type } of rows) {
    const direction = typeDirection(type);
    if (direction && amount) score += (direction === "out" ? 1 : -1) * Math.sign(amount);
  }
  // All-positive amounts carry no sign information.
  return rows.some((row) => row.amount < 0) && score < 0 ? -1 : 1;
}

/** "JOE'S, INC" without quotes splits into two cells and pushes the amount out of its column. */
function rejoinSplitDescription(row: string[], mapping: ColumnMapping, width: number): string[] {
  const extra = row.length - width, at = mapping.descriptionColumn, amount = mapping.amountColumn ?? mapping.debitColumn;
  if (extra <= 0 || at === null || amount === null || amount < at || row.slice(width).every((value) => !value?.trim())) return row;
  if (parseMoney(row[amount]) && !row[amount + extra]?.trim()) return row;
  const joined = [...row.slice(0, at), row.slice(at, at + extra + 1).join(", ").replace(/,\s+/g, ", "), ...row.slice(at + extra + 1)];
  return parseMoney(joined[amount]) || (mapping.creditColumn !== null && parseMoney(joined[mapping.creditColumn])) ? joined : row;
}

/** A dated amount is still real money when its description is blank. Use whatever else the row says. */
function describeWithoutText(row: string[], mapping: ColumnMapping): string {
  const used = new Set([mapping.dateColumn, mapping.amountColumn, mapping.debitColumn, mapping.creditColumn, mapping.statusColumn, mapping.transactionTypeColumn]);
  const text = row.find((value, index) => !used.has(index) && /[a-z]{3}/i.test(value ?? "") && !parseStatementDate(value));
  return text?.trim() || "No description";
}

/**
 * Write a person's corrections into the table itself. The table is what gets saved with the
 * import, so changing the column mapping later keeps every correction.
 */
export function applyFixes(data: string[][], mapping: ColumnMapping, issues: RowIssue[], fixes: RowFixes, accepted: Iterable<number> = []): { data: string[][]; accepted: number[] } {
  const facts = columnFacts(data, mapping), lively = livelyLayout(data, mapping), next = data.map((row) => row), keep = new Set(accepted), drop = new Set<number>();
  const write = (row: string[], index: number | null, value: string) => { if (index === null) return; while (row.length <= index) row.push(""); row[index] = value; };
  const money = (amount: number) => facts.decimal === "," ? amount.toFixed(2).replace(".", ",") : amount.toFixed(2);
  for (const issue of issues) {
    const fix = fixes[issue.id], before = issue.entry;
    if (!fix || issue.row === null || !before || issue.kind === "left") continue;
    if (!fix.include) { if (issue.include) drop.add(issue.row); continue; }
    const { entry } = fix, same = entry.date === before.date && entry.amount === before.amount && entry.direction === before.direction && entry.description.trim() === before.description;
    if (same && issue.kind === "check") { if (!issue.include) keep.add(issue.row); continue; }
    if (!entry.amount || !entry.date) continue;
    const row = [...(facts.rows.find((item) => item.at === issue.row)?.row ?? data[issue.row])];
    write(row, mapping.dateColumn, entry.date);
    if (entry.description.trim() !== before.description || !cell(row, mapping.descriptionColumn).trim()) {
      write(row, mapping.descriptionColumn, entry.description.trim() || before.description);
      // What the person wrote is the whole description, so the other half must not be added to it.
      if (lively) write(row, mapping.descriptionColumn === lively.name ? lively.detail : lively.name, "");
    }
    if (facts.split) {
      const out = entry.direction === "out";
      write(row, mapping.debitColumn, out ? money(entry.amount * facts.debitSign) : "");
      write(row, mapping.creditColumn, out ? "" : money(entry.amount * facts.creditSign));
    } else if (mapping.amountSignConvention === "separate_column") write(row, mapping.amountColumn, `${money(entry.amount)} ${entry.direction === "out" ? "DR" : "CR"}`);
    else write(row, mapping.amountColumn, money((entry.direction === "out") === (mapping.amountSignConvention === "positive_is_expense") ? entry.amount : -entry.amount));
    // Tables made from bank downloads carry a plain type column for later re-mapping.
    if (JSON.stringify(data[0]) === JSON.stringify(accountHeadings)) row[3] = entry.direction === "out" ? "expense" : "income";
    next[issue.row] = row;
    keep.add(issue.row);
  }
  if (!drop.size) return { data: next, accepted: [...keep].sort((a, b) => a - b) };
  const moved = new Map<number, number>(), kept: string[][] = [];
  next.forEach((row, index) => { if (!drop.has(index)) { moved.set(index, kept.length); kept.push(row); } });
  return { data: kept, accepted: [...keep].flatMap((index) => moved.has(index) ? [moved.get(index)!] : []).sort((a, b) => a - b) };
}
