import { detectSigns } from "../direction";
import { accountLabel, buildAccount, type FileAccount, type FileRecord } from "./accounts";
import { dateOrder, parseStatementDate } from "./dates";
import { FileReadError } from "./errors";
import { commaDecimals, parseMoney } from "./money";

/** Quicken Interchange Format: one letter per line, and "^" ends each transaction. */
export const isQif = (text: string) => /^\s*!\s*(?:Type\s*:|Account\b|Option\s*:|Clear\s*:)/im.test(text.slice(0, 5000));

interface Entry { date: string; amount: string; payee: string; memo: string; number: string; category: string }
interface Section { name: string | null; type: string; entries: Entry[] }
const money = /^(?:bank|cash|ccard|oth a|oth l)$/i;

export function readQif(text: string): FileAccount[] {
  const sections: Section[] = [];
  let account: { name: string | null; type: string } = { name: null, type: "" }, section: Section | null = null, inAccount = false, investments = false;
  let fields: Record<string, string> = {};
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("!")) {
      const [, kind, value = ""] = line.match(/^!\s*(\w+)\s*:?\s*(.*)$/) ?? [];
      fields = {}; inAccount = /^account$/i.test(kind ?? "");
      if (!/^type$/i.test(kind ?? "")) { section = null; continue; }
      investments ||= /^invst/i.test(value);
      section = money.test(value.trim()) ? { name: account.name, type: value.trim(), entries: [] } : null;
      if (section) sections.push(section);
      continue;
    }
    if (line.startsWith("^")) {
      if (inAccount) account = { name: fields.N ?? null, type: fields.T ?? "" };
      else if (section && (fields.T || fields.U || (fields.D && fields.P))) section.entries.push({ date: fields.D ?? "", amount: fields.T ?? fields.U ?? "", payee: fields.P ?? "", memo: fields.M ?? "", number: fields.N ?? "", category: fields.L ?? "" });
      fields = {};
      continue;
    }
    // Split lines (S, E, $) repeat; the total on T already covers them.
    fields[line[0].toUpperCase()] ??= line.slice(1).trim();
  }
  // The last transaction is sometimes missing its "^".
  if (section && fields.D && (fields.T || fields.U)) section.entries.push({ date: fields.D, amount: fields.T ?? fields.U, payee: fields.P ?? "", memo: fields.M ?? "", number: fields.N ?? "", category: fields.L ?? "" });

  const merged = new Map<string, Section>();
  for (const part of sections) {
    const key = `${part.name ?? ""}:${part.type.toLowerCase()}`, existing = merged.get(key);
    if (existing) existing.entries.push(...part.entries); else merged.set(key, part);
  }
  const filled = [...merged.values()].filter((part) => part.entries.length);
  if (!filled.length) throw new FileReadError(investments ? "This file only has investment trades. Jarback works with checking, savings and credit card transactions." : "That Quicken file doesn’t have any bank or card transactions in it.", investments ? "unsupported" : "empty");

  const order = dateOrder(filled.flatMap((part) => part.entries.map((entry) => entry.date)));
  return filled.map((part, index) => {
    const card = /^ccard$/i.test(part.type) || /^oth l$/i.test(part.type), decimal = commaDecimals(part.entries.map((entry) => entry.amount));
    // Quicken starts each account with an "Opening Balance" entry. It is not money that moved.
    const entries = part.entries.filter((entry) => !/^opening balance$/i.test(entry.payee));
    const amounts = entries.map((entry) => parseMoney(entry.amount, decimal)?.value ?? null);
    const reading = detectSigns(entries.map((entry, at) => ({ amount: amounts[at] ?? 0, description: `${entry.payee} ${entry.memo}` })), card ? "card" : "bank");
    // Quicken writes money out as negative. Only clear evidence that this bank does not can change that.
    const flip = reading.sure && reading.convention === "positive_is_expense" && amounts.some((amount) => amount !== null && amount > 0) ? -1 : 1;
    const records = entries.map((entry, at): FileRecord => {
      const date = parseStatementDate(entry.date.replace(/\s+/g, ""), order) ?? parseStatementDate(entry.date, order), check = /^\d+$/.test(entry.number) ? entry.number : "";
      return { date: date ?? entry.date, amount: amounts[at] === null ? entry.amount : amounts[at] * flip, description: entry.payee || entry.memo || (check ? `CHECK ${check}` : ""), memo: entry.memo, check, category: entry.category };
    });
    const subtype = card ? "card" as const : /sav/i.test(part.name ?? "") ? "savings" as const : "checking" as const;
    const last4 = part.name?.match(/(\d{4})\D*$/)?.[1] ?? null;
    return buildAccount({ key: `${part.name ?? index}:${part.type}`, label: part.name ?? accountLabel(subtype, null), kind: card ? "card" : "bank", subtype, last4, bank: null, balance: null }, records);
  });
}
