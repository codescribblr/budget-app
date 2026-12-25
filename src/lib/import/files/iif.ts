import { accountLabel, buildAccount, type FileAccount, type FileRecord } from "./accounts";
import { parseStatementDate } from "./dates";
import { FileReadError } from "./errors";
import { parseMoney } from "./money";
import { originalText } from "../issues";

/** QuickBooks Desktop's IIF: tab-separated rows whose first cell says what kind of row it is. */
export const isIif = (text: string) => /^\s*"?!(?:HDR|ACCNT|TRNS|SPL|CUST|VEND|CLASS|INVITEM)"?\t/im.test(text.slice(0, 20000));

/** Bills and invoices are promises. Only entries that moved money through an account count. */
const notMoney = /^(?:BILL|INVOICE|ESTIMATE|ESTIMATES|CREDIT ?MEMO|BILL REFUND|PURCHASE ORDER|PURCHORD|SALES ORDER|BEGINBALCHECK)$/i;

export function readIif(text: string): FileAccount[] {
  const headings = new Map<string, string[]>(), types = new Map<string, string>();
  const found = new Map<string, FileRecord[]>(), promises: { message: string; original: string }[] = [];
  let current = { type: "", date: "", name: "", memo: "", number: "" };
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (!line.trim()) continue;
    const cells = line.split("\t").map((cell) => cell.trim().replace(/^"(.*)"$/, "$1").replace(/""/g, '"')), kind = cells[0].toUpperCase();
    if (kind.startsWith("!")) { headings.set(kind.slice(1), cells.map((cell) => cell.toUpperCase())); continue; }
    const names = headings.get(kind);
    if (!names) continue;
    const get = (name: string) => cells[names.indexOf(name)] ?? "";
    if (kind === "ACCNT") { types.set(get("NAME"), get("ACCNTTYPE").toUpperCase()); continue; }
    if (kind !== "TRNS" && kind !== "SPL") continue;
    if (kind === "TRNS") current = { type: get("TRNSTYPE"), date: get("DATE"), name: get("NAME"), memo: get("MEMO"), number: get("DOCNUM") };
    const account = get("ACCNT"), type = types.get(account);
    // With an account list, any line on a bank or card account counts, including both ends of a
    // transfer. Without one, the first line of each entry is the account the money moved through.
    if (types.size ? !(type === "BANK" || type === "CCARD") : kind === "SPL") continue;
    if (!account) continue;
    if (notMoney.test(current.type)) {
      if (kind === "TRNS") promises.push({ message: "Bills and invoices, which aren’t payments yet", original: originalText([current.date, current.name, current.type, get("AMOUNT")]) });
      continue;
    }
    const day = get("DATE") || current.date, date = parseStatementDate(day) ?? day, amount = parseMoney(get("AMOUNT"))?.value ?? get("AMOUNT");
    const name = get("NAME") || current.name, memo = get("MEMO") || current.memo;
    const list = found.get(account) ?? [];
    list.push({ date, amount, description: name || memo || current.type, memo, check: /^\d+$/.test(current.number) ? current.number : "" });
    found.set(account, list);
  }
  if (!found.size) throw new FileReadError("That QuickBooks file doesn’t have any bank or card transactions in it. Lists of accounts, customers and invoices can’t be imported.", "empty");
  return [...found].map(([name, records], index) => {
    const card = types.get(name) === "CCARD" || /credit card|visa|mastercard|amex/i.test(name), subtype = card ? "card" as const : /sav/i.test(name) ? "savings" as const : "checking" as const;
    return buildAccount({ key: name, label: accountLabel(subtype, null, name), kind: card ? "card" : "bank", subtype, last4: name.match(/(\d{4})\D*$/)?.[1] ?? null, bank: null, balance: null }, records, { leftOut: index ? [] : promises });
  });
}
