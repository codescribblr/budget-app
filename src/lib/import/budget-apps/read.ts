import type { ParsedTransaction } from "../../import-types";
import { accountMapping } from "../files/accounts";
import { originalText, type RowFixes, type RowIssue } from "../issues";
import { applyFixes, readRows, type RowReading } from "../read-rows";
import type { AppId } from "./apps";
import { incomeName, transferName, type OldCategoryName, type OldFiles, type OldPart, type OldPlanLine, type OldRecord } from "./tables";

/** A budget from another app, with every row accounted for: brought over, needing a look, or listed as left out. */
export type OldRole = "spend" | "income" | "transfer";
export interface OldCategory extends OldCategoryName { role: OldRole }
export interface OldTransaction {
  date: string;
  description: string;
  payee: string;
  memo: string;
  /** Always positive. */
  amount: number;
  direction: "in" | "out";
  kind: OldRole;
  account: string | null;
  parts: OldPart[];
  tags: string[];
  /** The same for the same transaction in a newer export, so bringing it over twice adds it once. */
  hash: string;
  original: Record<string, string>;
}
export interface OldAccount {
  name: string;
  type: "checking" | "savings" | "cash" | "card" | "tracking";
  /** Money in it, or for a card what is owed. Null when the file cannot say. */
  balance: number | null;
  count: number;
  last: string;
  /** Emptied or untouched for a while, so probably closed. */
  closed: boolean;
}
export interface OldBudget {
  app: AppId;
  files: string[];
  asOf: string;
  transactions: OldTransaction[];
  categories: Map<string, OldCategory>;
  plan: OldPlanLine[];
  accounts: OldAccount[];
  from: string | null;
  to: string | null;
  issues: RowIssue[];
  warnings: string[];
}

const transferPayee = /^transfer ?:/i;
const cardWords = /visa|master ?card|\bamex\b|american express|discover|\bcredit\b|\bcard\b|sapphire|freedom|quicksilver|venture|double cash|\bciti\b|barclay|synchrony/i;
const trackingWords = /mortgage|\bloan|invest|401 ?\(?k|\b403|\bira\b|\broth\b|brokerage|retire|\bhsa\b|pension|529|\bcar value|vehicle|home value|\bhouse\b|property|\basset|crypto|vanguard|fidelity|schwab|robinhood/i;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const cents = (value: number) => Math.round(value * 100);

export function readOldBudget(files: OldFiles, fixes: RowFixes = {}): OldBudget {
  const first: RowReading = readRows(files.table, accountMapping);
  let reading = first;
  if (Object.keys(fixes).length) {
    const { data, accepted } = applyFixes(files.table, accountMapping, first.issues, fixes);
    reading = readRows(data, accountMapping, { accepted });
  }
  const categories = findRoles(files, reading.transactions), hashes = new Map<string, number>();
  const transactions = reading.transactions.map((row): OldTransaction => {
    const { record } = recordOf(files, row), amount = Math.abs(row.amount), direction = row.transaction_type === "income" ? "in" as const : "out" as const;
    const roles = new Set(record.parts.map((part) => categories.get(part.category)!.role));
    // A payment to a loan you track has a category, so it is spending. A plain move between accounts has none.
    const kind: OldRole = record.hidden || (transferPayee.test(record.payee) && !roles.has("spend")) ? "transfer" : roles.has("spend") ? "spend" : roles.has("transfer") ? "transfer" : roles.has("income") ? "income" : "spend";
    const total = record.parts.reduce((sum, part) => sum + cents(part.amount), 0);
    const parts = record.parts.length > 1 && total === cents(amount) ? record.parts : record.parts.slice(0, 1).map((part) => ({ ...part, amount }));
    const memo = record.memo && !row.description.toLowerCase().includes(record.memo.toLowerCase()) ? record.memo : "";
    // The category and note are left out, so a row someone tidied up in the old app is still the same row next time.
    const base = JSON.stringify([files.app, record.account, row.date, row.description, row.transaction_type, amount]);
    const times = (hashes.get(base) ?? 0) + 1;
    hashes.set(base, times);
    return { date: row.date, description: memo ? `${row.description} (${memo})`.slice(0, 400) : row.description, payee: row.description, memo: record.memo, amount, direction, kind, account: record.account, parts, tags: record.tags,
      hash: fingerprint(`${base}#${times}`), original: record.original };
  });
  transactions.sort((a, b) => a.date.localeCompare(b.date));
  const { accounts, tracked } = findAccounts(files, transactions, categories);
  const watching = (row: OldTransaction) => !!row.account && tracked.has(row.account) && !row.parts.length;
  const kept = transactions.filter((row) => !watching(row)), updates = transactions.filter(watching);
  return {
    app: files.app, files: files.files, asOf: files.asOf, transactions: kept, categories, plan: files.plan, accounts, from: kept[0]?.date ?? null, to: kept[kept.length - 1]?.date ?? null,
    // Show the row the way their file has it, not the way we lay it out to read it.
    issues: [...first.issues.map((issue) => { const record = issue.row === null ? null : files.records[Number(files.table[issue.row]?.[7] || -1)]; return record ? { ...issue, original: originalText(Object.values(record.original)) } : issue; }), ...files.leftOut.map((row, index): RowIssue => ({ id: `old-${index}`, kind: "left", message: row.message, original: row.original, row: null, entry: null, include: false })),
      ...updates.map((row, index): RowIssue => ({ id: `track-${index}`, kind: "left", message: "Value updates on investments, loans or property", original: `${row.date} · ${row.account} · ${row.description} · ${row.amount.toFixed(2)}`, row: null, entry: null, include: false }))],
    warnings: files.warnings,
  };
}
function recordOf(files: OldFiles, row: ParsedTransaction): { record: OldRecord } {
  const cells = JSON.parse(row.originalData as string) as string[];
  return { record: files.records[Number(cells[7])] };
}

/** What each category is for. Income and transfers never become envelopes. */
function findRoles(files: OldFiles, rows: ParsedTransaction[]) {
  const flow = new Map<string, { in: number; out: number }>();
  for (const row of rows) for (const part of recordOf(files, row).record.parts) {
    const entry = flow.get(part.category) ?? { in: 0, out: 0 };
    entry[row.transaction_type === "income" ? "in" : "out"] += part.amount;
    flow.set(part.category, entry);
  }
  return new Map([...files.categories].map(([key, item]): [string, OldCategory] => {
    const moved = flow.get(key) ?? { in: 0, out: 0 }, mostlyIn = moved.in > moved.out * 2;
    const role: OldRole = item.cardPayment || /^internal master category$/i.test(item.group ?? "") && !/^inflow/i.test(item.name) || (transferName.test(item.name) && !item.group) || (/^transfers?$/i.test(item.group ?? "")) ? "transfer"
      // "Income tax" and "Interest" on a card are spending, whatever they are called.
      : item.incomeGroup || (incomeName.test(item.name) && (mostlyIn || /^(?:inflow|ready to assign|to be budgeted|\[?available)/i.test(item.name))) ? "income" : "spend";
    return [key, { ...item, role }];
  }));
}

function findAccounts(files: OldFiles, transactions: OldTransaction[], categories: Map<string, OldCategory>) {
  const cards = new Set([...categories.values()].filter((item) => /^credit card payments?$/i.test(item.group ?? "")).map((item) => item.name.toLowerCase()));
  const names = new Map<string, OldTransaction[]>();
  for (const name of [...files.sums.keys(), ...files.balances.keys()]) if (!names.has(name)) names.set(name, []);
  for (const row of transactions) if (row.account) names.get(row.account)?.push(row);
  const end = transactions[transactions.length - 1]?.date ?? files.asOf, tracked = new Set<string>();
  const accounts = [...names].map(([name, rows]): OldAccount => {
    const said = files.kinds.get(name) ?? "", last = rows[rows.length - 1]?.date ?? files.balances.get(name)?.date ?? "";
    const plain = rows.filter((row) => !transferPayee.test(row.payee));
    // YNAB gives purchases in budget accounts a category. An account where nothing has one is only being watched.
    const watched = files.app === "ynab" && !cards.has(name.toLowerCase()) && !rows.some((row) => row.parts.length) && (plain.length > 0 || trackingWords.test(name)) && !/check|spend|debit|cash|wallet/i.test(name);
    const type: OldAccount["type"] = cards.has(name.toLowerCase()) || /credit|card/i.test(said) || (!cards.size && !said && cardWords.test(name)) ? "card"
      : watched || (/invest|loan|mortgage|brokerage|retire|property|asset|other/i.test(said) || (!said && files.app !== "ynab" && trackingWords.test(name))) ? "tracking"
      : /sav|money market/i.test(said) || /sav|money market|emergency|\bhysa\b/i.test(name) ? "savings" : /^cash$|wallet|\bcash\b/i.test(name) && !/cash (?:back|app|management|rewards)/i.test(name) ? "cash" : "checking";
    if (type === "tracking") tracked.add(name);
    const stated = files.balances.get(name)?.amount, summed = files.app === "ynab" ? files.sums.get(name) : undefined, money = stated ?? summed;
    const balance = money === undefined ? null : type === "card" ? Math.max(0, stated !== undefined ? Math.abs(stated) : -money) : money;
    return { name, type, balance: balance === null ? null : Math.round(balance * 100) / 100, count: rows.length, last, closed: !!last && (balance === null ? daysApart(last, end) > 120 : balance === 0 && daysApart(last, end) > 60) };
  }).sort((a, b) => Number(a.closed) - Number(b.closed) || b.count - a.count);
  return { accounts, tracked };
}

/** Recognises the same row next time. The bank importer's 32-bit hash would drop real purchases from a long history by coincidence. */
export function fingerprint(text: string) {
  const half = (seed: number) => {
    let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
    for (let at = 0; at < text.length; at++) { const code = text.charCodeAt(at); a = Math.imul(a ^ code, 2654435761); b = Math.imul(b ^ code, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return [b, a].map((part) => (part >>> 0).toString(16).padStart(8, "0")).join("");
  };
  return `${half(0)}${half(0x9e3779b9)}`;
}
