import { commaDecimals, parseMoney } from "../files/money";
import { FileReadError } from "../files/errors";
import { FILE_LIMIT } from "../files/formats";
import { decodeText } from "../files/text";
import { originalText } from "../issues";
import { accountHeadings } from "../files/accounts";
import { appName, type AppId } from "./apps";
import type { ColumnChoice } from "./columns";

/**
 * Opens an export from another budgeting app and puts every file into one shape. Apps are told
 * apart by their column names, so a renamed file still works, and a table from an app we do not
 * know is read by the same rules as long as it has a date, an amount and a category.
 */
export interface OldPart { category: string; amount: number }
export interface OldRecord {
  account: string | null;
  payee: string;
  memo: string;
  /** The bank's own wording, when the app keeps it beside a tidied name. */
  bankText: string;
  /** Category keys. More than one for a split purchase. */
  parts: OldPart[];
  tags: string[];
  /** Hidden from the budget in the old app, so it never counted as spending there. */
  hidden: boolean;
  /** What the file says, by column name, kept with the import. */
  original: Record<string, string>;
}
export interface OldCategoryName { key: string; group: string | null; name: string; hidden: boolean; cardPayment: boolean; incomeGroup: boolean }
export interface OldPlanLine { month: string | null; category: string; planned: number | null; activity: number | null; available: number | null }
export interface OldFiles {
  app: AppId;
  files: string[];
  /** The day the export was made, as near as the file can say. */
  asOf: string;
  /** Rows in the same layout every bank file uses. The last column is a position in `records`. */
  table: string[][];
  records: OldRecord[];
  categories: Map<string, OldCategoryName>;
  plan: OldPlanLine[];
  /** Sums of everything in the file, for apps whose history starts from an opening balance. */
  sums: Map<string, number>;
  balances: Map<string, { amount: number; date: string }>;
  kinds: Map<string, string>;
  leftOut: { message: string; original: string }[];
  warnings: string[];
}

const clean = (text: string | null | undefined) => (text ?? "").replace(/^\uFEFF/, "").replace(/\s+/g, " ").trim();
const heading = (text: string | null | undefined) => clean(text).replace(/_/g, " ").toLowerCase();
export const categoryKey = (group: string | null, name: string) => `${(group ?? "").trim().toLowerCase()}|${name.trim().toLowerCase()}`;

const wanted = {
  date: ["date", "transaction date", "date posted", "posted date", "postedon", "posted on", "txn date", "trans date", "purchase date", "date of purchase", "when", "day"],
  payee: ["payee", "merchant", "merchant name", "name", "description", "simple description", "title", "where", "store", "vendor", "paid to", "place"],
  better: ["custom name"],
  bank: ["original statement", "original description", "original name", "description", "full description"],
  category: ["sub category", "subcategory", "category", "envelope", "item", "budget item", "category name", "bucket", "budget category", "expense category", "spending category", "jar", "fund", "pot"],
  group: ["category group", "master category", "parent category", "parent categories", "budget group", "category group name", "group"],
  pair: ["category group/category"],
  memo: ["memo", "notes", "note", "comments"],
  account: ["account", "account name"],
  kind: ["account type"],
  amount: ["amount", "amount (usd)", "amount usd", "transaction amount", "cost", "price", "amount spent", "value", "total"],
  out: ["outflow", "money out", "expense", "expenses", "debit"],
  in: ["inflow", "money in", "income", "credit"],
  type: ["type", "transaction type"],
  status: ["status", "state"],
  tags: ["tags", "labels", "flag"],
  skip: ["excluded", "ignored from"],
  details: ["details"],
  month: ["month"],
  planned: ["assigned", "budgeted", "planned", "budget", "budget amount", "monthly budget", "monthly amount", "monthly"],
  activity: ["activity", "outflows", "spent", "received", "spent/received", "actual"],
  available: ["available", "category balance"],
  balance: ["balance"],
} satisfies Record<string, string[]>;
type Column = keyof typeof wanted;
type Columns = Record<Column, number>;

interface Table { kind: "transactions" | "plan" | "balances"; app: AppId; columns: Columns; header: string[]; rows: string[][]; file: string; month: string | null }

const signatures: [AppId, (has: (...names: string[]) => boolean) => boolean][] = [
  ["ynab", (has) => has("outflow", "inflow", "payee") && (has("category group/category") || has("master category") || has("category group"))],
  ["ynab", (has) => has("month", "available") && (has("assigned") || has("budgeted")) && has("category")],
  ["ynab", (has) => has("month", "master category", "budgeted", "category balance")],
  ["everydollar", (has) => has("group", "item") && (has("planned", "remaining") || has("merchant", "amount"))],
  ["goodbudget", (has) => has("envelope", "account", "name", "amount") && (has("details") || has("status"))],
  ["monarch", (has) => has("original statement", "merchant", "category", "account")],
  ["rocket", (has) => has("institution name", "amount", "category") && (has("custom name") || has("ignored from") || has("original date"))],
  ["copilot", (has) => has("parent category", "excluded", "amount") || has("account mask", "excluded")],
  ["mint", (has) => has("original description", "transaction type", "account name", "category")],
  ["simplifi", (has) => has("postedon", "payee", "category") || has("date", "account", "status", "payee", "category", "tags", "notes", "amount")],
  ["tiller", (has) => has("date", "category", "amount", "account", "institution") && (has("account #") || has("transaction id") || has("week"))],
  ["tiller", (has) => has("category", "group", "type") && !has("date")],
  ["empower", (has) => has("date", "account", "description", "category", "tags", "amount") && !has("status")],
  ["actual", (has) => has("account", "date", "payee", "notes", "category", "amount")],
];

/** A table read the way someone told us to. */
function matched(rows: string[][], file: string, choice: ColumnChoice): Table | null {
  const at = choice.headless ? -1 : rows.findIndex((row) => row.length === choice.header.length && row.every((cell, index) => clean(cell) === choice.header[index]));
  if (at < 0 && !(choice.headless && rows.some((row) => row.length === choice.header.length))) return null;
  const none = Object.fromEntries(Object.keys(wanted).map((key) => [key, -1])) as Columns, { date, category, amount, moneyIn, payee, account, memo } = choice, list = date < 0;
  const columns = { ...none, category, payee, account, memo, ...(list ? { planned: amount } : { date, ...(moneyIn >= 0 ? { out: amount, in: moneyIn } : { amount }) }) };
  return { kind: list ? "plan" : "transactions", app: "other", columns, header: choice.header, rows: rows.slice(at + 1).filter((row) => row.some((cell) => clean(cell))), file, month: monthIn(file) };
}
/** The row holding column names, and what the table under it is. */
function classify(rows: string[][], file: string): Table | null {
  for (let at = 0; at < Math.min(rows.length, 25); at++) {
    const header = rows[at].map(heading);
    if (header.filter(Boolean).length < 2) continue;
    const has = (...names: string[]) => names.every((name) => header.includes(name));
    const columns = Object.fromEntries(Object.entries(wanted).map(([key, names]) => [key, names.map((name) => header.indexOf(name)).find((index) => index >= 0) ?? -1])) as Columns;
    // "Description" can be the only name there is, or the bank's wording beside a tidied one.
    if (columns.bank === columns.payee) columns.bank = -1;
    const app = signatures.find(([, matches]) => matches(has))?.[0];
    const named = columns.category >= 0 || columns.pair >= 0, money = columns.amount >= 0 || columns.out >= 0 || columns.in >= 0;
    const make = (kind: Table["kind"]): Table => ({ kind, app: app ?? "other", columns, header: rows[at].map(clean), rows: rows.slice(at + 1).filter((row) => row.some((cell) => clean(cell))), file, month: monthIn(file) });
    if (columns.date >= 0 && money && named) return make("transactions");
    if (has("date", "balance", "account") && columns.amount < 0) return { ...make("balances"), app: "monarch" };
    if (columns.date < 0 && named) {
      if (app === "tiller") return tillerPlan(make("plan"));
      if (columns.planned >= 0 || columns.available >= 0) return make("plan");
      // A plain list: "Category, Amount".
      if (columns.amount >= 0) return { ...make("plan"), columns: { ...columns, planned: columns.amount } };
    }
  }
  return null;
}
const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "Dec 2026", "December 2026", "2026-12" and "12/2026" all name a month. */
export function monthIn(text: string): string | null {
  const iso = text.match(/(?:^|\D)(20\d\d)[-_/. ](0?[1-9]|1[0-2])(?=\D|$)/), us = text.match(/(?:^|\D)(0?[1-9]|1[0-2])[-_/. ](20\d\d)(?=\D|$)/);
  const word = text.match(/(?:^|[^a-z])(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-_., ]*(20\d\d)/i) ?? text.match(/(20\d\d)[-_., ]*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i);
  const make = (year: string, month: number) => `${year}-${String(month).padStart(2, "0")}`;
  if (word) return /^20/.test(word[1]) ? make(word[1], months.indexOf(word[2].toLowerCase()) + 1) : make(word[2], months.indexOf(word[1].toLowerCase()) + 1);
  return iso ? make(iso[1], +iso[2]) : us ? make(us[2], +us[1]) : null;
}
/** Tiller's Categories sheet has one column for each month. */
function tillerPlan(table: Table): Table {
  const at = table.header.map((name, index) => ({ index, month: monthIn(name) })).filter((entry) => entry.month);
  const latest = at.length ? at[at.length - 1] : null;
  return { ...table, columns: { ...table.columns, planned: latest?.index ?? -1 }, month: latest?.month ?? null };
}

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;
const localDay = (time: number) => { const day = new Date(time); return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`; };

export async function tablesIn(file: File): Promise<{ name: string; rows: string[][] }[]> {
  if (!file.size) throw new FileReadError(`${file.name} is empty. Try downloading it again.`, "empty");
  if (file.size > FILE_LIMIT) throw new FileReadError(`${file.name} is larger than 15 MB. Try a shorter date range.`, "too-large");
  return tablesFrom(new Uint8Array(await file.arrayBuffer()), file.name, 0);
}
async function tablesFrom(bytes: Uint8Array, name: string, depth: number): Promise<{ name: string; rows: string[][] }[]> {
  const { readDelimited } = await import("../files/table");
  if (isZip(bytes)) {
    const { openZip } = await import("../files/zip"), entries = [...openZip(bytes).values()];
    if (entries.some((entry) => entry.name.startsWith("xl/"))) return (await import("../files/excel")).readSheets(bytes).then((sheets) => sheets.map((sheet) => ({ name: `${name} ${sheet.name}`, rows: sheet.rows })));
    if (entries.some((entry) => /db\.sqlite$/i.test(entry.name))) throw new FileReadError("That’s Actual’s full backup, which only Actual can open. In Actual, open All accounts and choose Export from its menu to get a CSV instead.", "unsupported");
    const inside = entries.filter((entry) => /\.(?:csv|tsv|txt|xlsx)$/i.test(entry.name) && !/(?:^|\/)(?:__MACOSX|\.)/.test(entry.name)).slice(0, 40);
    if (!inside.length || depth > 0) throw new FileReadError(`We couldn’t find a budget or a list of transactions inside ${name}.`, "unsupported");
    return (await Promise.all(inside.map(async (entry) => tablesFrom(await entry.read(), entry.name, depth + 1)))).flat();
  }
  if ([0xd0, 0xcf, 0x11, 0xe0].every((byte, index) => bytes[index] === byte)) return (await import("../files/excel")).readSheets(bytes).then((sheets) => sheets.map((sheet) => ({ name: `${name} ${sheet.name}`, rows: sheet.rows })));
  const text = decodeText(bytes), { isQif, readQif } = await import("../files/qif");
  if (isQif(text)) return readQif(text).map((account) => ({ name, rows: [["Quicken", "Date", "Payee", "Amount", "Memo", "Category", "Account", "Account Type"],
    ...account.rows.slice(1).map((row) => ["", row[0], row[1], row[2], row[4], row[6], account.label, account.kind === "card" ? "card" : account.subtype ?? ""])] }));
  if (/^\s*[<{[]/.test(text) || /\u0000/.test(text.slice(0, 2000))) throw new FileReadError(`We can’t read ${name}. Look for a CSV or Excel choice when you export.`, "unsupported");
  // Budget tables have no dates, so the bank reader's own guess at the separator can miss.
  const first = text.split(/\r\n|\r|\n/, 1)[0] ?? "", count = (mark: string) => first.split(mark).length;
  const mark = ["\t", ";", ","].sort((a, b) => count(b) - count(a))[0], rows = readDelimited(text);
  if (classify(rows, name)) return [{ name, rows }];
  const Papa = (await import("papaparse")).default;
  return [{ name, rows: Papa.parse<string[]>(text, { delimiter: count(mark) > 1 ? mark : "," }).data }];
}

export const incomeName = /^(?:inflow\b.*|(?:all )?income\b.*|.*\bincome|ready to assign|to be budgeted|available(?: (?:this|next) month)?|\[?available\]?|pay ?checks?|pay ?days?|salary|wages|bonus(?:es)?|dividends?|interest(?: earned)?|deposits?)$/i;
export const transferName = /^(?:\[?.*\btransfers?\]?|transfer:.*|(?:credit )?card payments?|credit card payments?:.*|payments?|balance adjustments?|adjustments?|hide from budgets.*|\[(?!available\]).+\])$/i;
const openingPayee = /^\W*(?:starting|initial|opening) balance\b/i;
const adjustPayee = /^(?:reconciliation |manual )?balance adjustment\b/i;
const fillName = /^(?:fill(?:ed)? envelopes?|envelope (?:transfer|fill)|add income to envelopes?)\b/i;

/** Banks use some of the same formats. Only a file that already has categories came from a budgeting app. */
export const isBudgetExport = (opened: OldFiles | null): opened is OldFiles => !!opened && opened.app !== "other" && opened.categories.size >= 3;
/** Read every file someone chose as one budget. */
export async function openOldBudget(files: File[], choice?: ColumnChoice | null): Promise<OldFiles | null> {
  const tables: Table[] = [], unread: string[] = [];
  for (const file of files) {
    const found = (await tablesIn(file)).map((entry) => choice && matched(entry.rows, entry.name, choice) || classify(entry.rows, entry.name)).filter((table): table is Table => !!table && table.rows.length > 0);
    if (!found.length) unread.push(file.name);
    // Quicken's own layout is marked in the first column, which no other table has.
    tables.push(...found.map((table) => table.header[0] === "Quicken" ? { ...table, app: "quicken" as const } : table));
  }
  if (!tables.length) return null;
  const app = tables.find((table) => table.app !== "other")?.app ?? "other", latest = files.reduce((time, file) => Math.max(time, file.lastModified || 0), 0);
  const result: OldFiles = {
    app, files: files.map((file) => file.name), asOf: localDay(latest || Date.now()), table: [accountHeadings], records: [], categories: new Map(), plan: [], sums: new Map(), balances: new Map(), kinds: new Map(), leftOut: [],
    warnings: unread.length ? [`We couldn’t find a budget or transactions in ${unread.join(", ")}, so ${unread.length === 1 ? "it was" : "they were"} skipped.`] : [],
  };
  // Categories come first, because which way an amount goes can depend on them.
  for (const table of tables) if (table.kind === "plan") readPlan(table, result);
  const seen = new Set<string>();
  for (const table of tables) {
    const same = JSON.stringify([table.header, table.rows.slice(0, 50), table.rows.length]);
    if (seen.has(same)) continue;
    seen.add(same);
    if (table.kind === "transactions") readTransactions(table, result); else if (table.kind === "balances") readBalances(table, result);
  }
  return result;
}

function nameCategory(table: Table, row: string[], result: OldFiles): string | null {
  const { columns } = table, cell = (column: Column) => columns[column] < 0 ? "" : clean(row[columns[column]]);
  let group: string | null = cell("group") || null, name = cell("category");
  const pair = cell("pair");
  if (!name && pair) { const at = pair.indexOf(": "); group ??= at > 0 ? pair.slice(0, at) : null; name = at > 0 ? pair.slice(at + 2) : pair; }
  // Quicken writes "Auto:Fuel" and marks a transfer as [Savings].
  if (table.app === "quicken" && name.includes(":") && !/^\[/.test(name)) { const at = name.indexOf(":"); group = name.slice(0, at).trim(); name = name.slice(at + 1).trim() || group; }
  if (!name || /^(?:uncategori[sz]ed|none|n\/a|needs? (?:a )?category|\(?no category\)?|this needs a category)$/i.test(name)) return null;
  return addCategory(result, group, name);
}
function addCategory(result: OldFiles, group: string | null, name: string) {
  // Tiller keeps groups on another sheet, so a bare name belongs to the category already known by it.
  const alone = group ? [] : [...result.categories.values()].filter((item) => item.name.toLowerCase() === name.toLowerCase());
  if (alone.length === 1) return alone[0].key;
  const key = categoryKey(group, name);
  if (!result.categories.has(key)) result.categories.set(key, { key, group, name: name.slice(0, 90), hidden: /^hidden categories$/i.test(group ?? ""), cardPayment: /^credit card payments?$/i.test(group ?? ""), incomeGroup: /^(?:inflow|income)\b/i.test(group ?? "") });
  return key;
}
const readNumber = (row: string[], index: number, decimal: ReturnType<typeof commaDecimals>) => index < 0 ? null : parseMoney(row[index], decimal)?.value ?? null;

function readPlan(table: Table, result: OldFiles) {
  const { columns } = table, decimal = commaDecimals(table.rows.flatMap((row) => [columns.planned, columns.activity, columns.available].map((index) => index < 0 ? "" : row[index])));
  for (const row of table.rows) {
    const category = nameCategory(table, row, result);
    if (!category || /^(?:sub ?|grand )?totals?$/i.test(category.split("|")[1])) { if (category) result.categories.delete(category); continue; }
    const type = table.app === "tiller" ? clean(row[table.header.findIndex((name) => heading(name) === "type")]) : "", known = result.categories.get(category)!;
    if (/income/i.test(type)) known.incomeGroup = true; else if (/transfer/i.test(type)) known.cardPayment = true;
    const month = columns.month < 0 ? table.month : monthIn(clean(row[columns.month]));
    result.plan.push({ month, category, planned: readNumber(row, columns.planned, decimal), activity: readNumber(row, columns.activity, decimal), available: readNumber(row, columns.available, decimal) });
  }
}
function readBalances(table: Table, result: OldFiles) {
  const at = { date: table.header.findIndex((name) => heading(name) === "date"), balance: table.columns.balance, account: table.columns.account };
  for (const row of table.rows) {
    const name = clean(row[at.account]), date = clean(row[at.date]), amount = parseMoney(row[at.balance])?.value;
    if (!name || amount === undefined || !/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
    if ((result.balances.get(name)?.date ?? "") <= date.slice(0, 10)) result.balances.set(name, { amount, date: date.slice(0, 10) });
  }
}

const roundCents = (value: number) => Math.round(value * 100) / 100;
/** Apps where a purchase is written as a positive number. Everywhere else money out is negative. */
const spendingIsPositive = new Set<AppId>(["rocket", "copilot"]);
/** "Groceries|-40.00||Household|-12.50", or one envelope alone. */
function goodbudgetParts(details: string, total: number, result: OldFiles): OldPart[] | null {
  const parts = details.split("||").map((piece) => piece.match(/^\s*(.+?)\s*\|\s*([-+$\d.,()]+)\s*$/)).map((found) => found && { name: found[1], amount: parseMoney(found[2])?.value ?? null });
  if (parts.some((part) => !part || part.amount === null)) return null;
  const sum = parts.reduce((value, part) => value + part!.amount!, 0);
  if (Math.abs(Math.abs(sum) - Math.abs(total)) > 0.01) return null;
  return parts.map((part) => ({ category: addCategory(result, null, part!.name), amount: roundCents(part!.amount!) }));
}

interface Line { raw: string[]; record: OldRecord; date: string; text: string; value: number | null; category: string | null; split: { part: number; of: number } | null }
function readTransactions(table: Table, result: OldFiles) {
  const { columns, app } = table, cell = (row: string[], column: Column) => columns[column] < 0 ? "" : clean(row[columns[column]]);
  const flows = columns.out >= 0 || columns.in >= 0 && columns.amount < 0;
  const decimal = commaDecimals(table.rows.flatMap((row) => (flows ? [columns.out, columns.in] : [columns.amount]).map((index) => index < 0 ? "" : row[index])));
  let undivided = 0;
  const lines: Line[] = [];
  for (const raw of table.rows) {
    const original = originalText(raw), date = cell(raw, "date"), leave = (message: string) => { result.leftOut.push({ message, original }); };
    const category = nameCategory(table, raw, result), account = cell(raw, "account").replace(/^\[none\]$/i, "") || null;
    const payee = cell(raw, "better") || cell(raw, "payee") || cell(raw, "bank"), memo = cell(raw, "memo");
    if (/^pending$/i.test(cell(raw, "status"))) { leave(`Still pending in ${app === "other" ? "your old app" : appName(app)}`); continue; }
    let value: number | null, text: string;
    if (flows) {
      const outText = cell(raw, "out"), inText = cell(raw, "in"), out = parseMoney(outText, decimal), into = parseMoney(inText, decimal);
      value = out || into ? roundCents((into?.value ?? 0) - (out?.value ?? 0)) : null;
      // One side can be unreadable while the other just says 0.00.
      if (!value && [[outText, out], [inText, into]].some(([said, read]) => said && !read)) value = null;
      text = outText && !out ? `-${outText}` : inText || outText;
    } else { text = cell(raw, "amount"); value = parseMoney(text, decimal)?.value ?? null; }
    // Filling envelopes can be renamed, such as "June Budget", but it never belongs to an account.
    if (app === "goodbudget" && (fillName.test(payee) || !account && !category && (!value || /\b(?:budget|fill)\b/i.test(payee)))) { leave("Money moved between envelopes, not a transaction"); continue; }
    const record: OldRecord = {
      account, payee, memo, bankText: cell(raw, "bank") !== payee ? cell(raw, "bank") : "", parts: category ? [{ category, amount: Math.abs(value ?? 0) }] : [],
      tags: app === "ynab" ? [cell(raw, "tags")].filter(Boolean) : cell(raw, "tags").split(/[,;|]/).map(clean).filter(Boolean).slice(0, 12),
      hidden: /^(?:true|yes|1|everything|budget|all)$/i.test(cell(raw, "skip")), original: Object.fromEntries(table.header.map((name, index) => [name || `Column ${index + 1}`, clean(raw[index])]).filter(([, value]) => value)),
    };
    const split = memo.match(/^\(?split \(?(\d+)\s*\/\s*(\d+)\)?\)?\s*(.*)$/i);
    if (split) record.memo = split[3].trim();
    if (account && columns.kind >= 0 && cell(raw, "kind")) result.kinds.set(account, cell(raw, "kind"));
    lines.push({ raw, record, date, text, value, category, split: split ? { part: +split[1], of: +split[2] } : null });
  }
  // Settle which sign means spending from what the file actually does. A few apps have changed theirs.
  const roles = (key: string | null) => { const found = key ? result.categories.get(key) : null; return !found ? "none" : found.incomeGroup || (incomeName.test(found.name) && !found.group) ? "income" : found.cardPayment || transferName.test(found.name) ? "transfer" : "spend"; };
  if (!flows) {
    const typed = columns.type >= 0 ? lines.map((line) => /^(?:debit|expenses?|spending|withdrawal|purchase|outflow)$/i.test(cell(line.raw, "type")) ? "out" as const : /^(?:credit|income|deposit|inflow)$/i.test(cell(line.raw, "type")) ? "in" as const : null) : [];
    const typeSays = typed.filter(Boolean).length > lines.length * 0.6;
    const signs = lines.filter((line, index) => line.value && (typeSays ? typed[index] === "out" : roles(line.category) === "spend" && !line.record.hidden)).map((line) => Math.sign(line.value!));
    const positive = signs.filter((sign) => sign > 0).length, expected = spendingIsPositive.has(app) || (typeSays && positive > signs.length / 2) ? 1 : -1;
    const seen = positive > signs.length / 2 ? 1 : -1, spending = signs.length >= 8 && Math.max(positive, signs.length - positive) / signs.length > 0.65 ? seen : expected;
    const unsigned = typeSays && !lines.some((line) => (line.value ?? 0) < 0);
    lines.forEach((line, index) => {
      const way = unsigned ? (typed[index] === "in" ? 1 : -1) : null;
      if (line.value !== null) line.value = way ? way * Math.abs(line.value) : typeSays && typed[index] === "in" && line.value > 0 && spending > 0 ? line.value : roundCents(line.value * -spending);
      else if (line.text && (way === -1 || spending > 0) && !/^[-(]/.test(line.text)) line.text = `-${line.text}`;
    });
  }
  // A list with a category but only positive amounts and no income still means spending.
  const add = (line: Line, value: number | null) => {
    const { record } = line, original = originalText(line.raw);
    if (record.account && value !== null) result.sums.set(record.account, roundCents((result.sums.get(record.account) ?? 0) + value));
    if (openingPayee.test(record.payee)) { result.leftOut.push({ message: "Starting balances. Your accounts start with today’s balance instead", original }); if (record.account && !result.kinds.has(record.account)) result.kinds.set(record.account, ""); return; }
    if (adjustPayee.test(record.payee)) { result.leftOut.push({ message: "Balance adjustments, which aren’t purchases", original }); return; }
    const at = result.records.push(record) - 1, description = (record.payee || record.bankText || record.memo || (line.category ? result.categories.get(line.category)!.name : "")).slice(0, 200);
    result.table.push([line.date, description, value === null ? line.text : value.toFixed(2), value === null ? "" : value < 0 ? "expense" : "income", record.memo, "", record.parts.map((part) => part.category).join("; "), String(at)]);
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.split && line.split.of > 1) {
      const group = lines.slice(index, index + line.split.of);
      const whole = group.length === line.split.of && group.every((item) => item.split?.of === line.split!.of && item.date === line.date && item.record.account === line.record.account && item.value !== null) && new Set(group.map((item) => item.split!.part)).size === group.length;
      const values = group.map((item) => item.value ?? 0).filter(Boolean);
      // A purchase with a refund inside it stays as separate rows, because an envelope split only goes one way.
      if (whole && values.length > 1 && (values.every((value) => value < 0) || values.every((value) => value > 0))) {
        const parts = group.filter((item) => item.value);
        const payee = parts.find((item) => !/^transfer : /i.test(item.record.payee))?.record.payee ?? line.record.payee;
        if (parts.every((item) => item.category)) {
          add({ ...line, category: parts[0].category, record: { ...line.record, payee, memo: [...new Set(parts.map((item) => item.record.memo).filter(Boolean))].join("; "), parts: parts.map((item) => ({ category: item.category!, amount: Math.abs(item.value!) })), original: { ...line.record.original, Parts: parts.map((item) => originalText(item.raw)).join(" / ").slice(0, 1500) } } }, roundCents(values.reduce((sum, value) => sum + value, 0)));
          index += group.length - 1;
          continue;
        }
      }
    }
    const details = app === "goodbudget" ? cell(line.raw, "details") : "";
    if (details.includes("|") && !line.category && line.value && line.value > 0 && (details.includes("||") || /^\s*\[available\]/i.test(details))) {
      // Pay waits in [Available] or goes straight into several envelopes. Read as refunds, it would cancel out real spending.
      line.record.parts = [{ category: addCategory(result, null, "[Available]"), amount: line.value }];
    } else if (details.includes("|") && line.value) {
      const parts = goodbudgetParts(details, line.value, result);
      if (parts && parts.every((part) => Math.sign(part.amount) === Math.sign(parts[0].amount))) line.record.parts = parts.map((part) => ({ ...part, amount: Math.abs(part.amount) }));
      else if (parts || !line.record.parts.length) undivided++;
    }
    add(line, line.value);
  }
  if (undivided) result.warnings.push(`${undivided} split ${undivided === 1 ? "purchase" : "purchases"} couldn’t be divided between envelopes. ${undivided === 1 ? "It comes" : "They come"} over without one.`);
}
