import { parseMoney } from "./money";
import { parseStatementDate } from "./dates";
import { FileReadError } from "./errors";
import { accountLabel, buildAccount, type FileAccount, type FileRecord } from "./accounts";
import { unescapeXml } from "./xml";
import { originalText } from "../issues";

/**
 * OFX, and the two versions banks label for other software: QFX (Quicken) and QBO (QuickBooks
 * Web Connect). Version 1 leaves most tags unclosed and version 2 is XML; reading tag by tag
 * handles both, along with the small mistakes banks make in either.
 */
export const isOfx = (text: string) => /^\s*(?:<\?xml[^>]*>\s*)?(?:<\?OFX|OFXHEADER\s*[:=]|<OFX>)/i.test(text) || /<OFX>[\s\S]*<(?:STMTTRN|BANKMSGSRS|CREDITCARDMSGS|INVSTMTMSGS|SONRS)/i.test(text.slice(0, 20000));

const tag = (block: string, name: string) => {
  const found = block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, "i"));
  return found ? unescapeXml(found[1]).trim() : "";
};
const blocks = (text: string, name: string, ends: string) =>
  [...text.matchAll(new RegExp(`<${name}>([\\s\\S]*?)(?=</${name}>|<${name}>|${ends})`, "gi"))].map((found) => found[1]);
const spends = /^(DEBIT|CHECK|POS|ATM|FEE|SRVCHG|PAYMENT|CASH|DIRECTDEBIT|REPEATPMT)$/i;
const receives = /^(CREDIT|DEP|DIRECTDEP|INT|DIV)$/i;
/** Wording that describes the machine, not the place. The memo usually has the merchant. */
const generic = /^(?:(?:RECURRING )?(?:DEBIT|CREDIT|CHECK|VISA|ATM|POS|ACH|WEB|PPD|CCD|EFT|ELECTRONIC|EXTERNAL|PRE-?AUTHORIZED|PREAUTHORIZED|POINT OF SALE|SIGNATURE|PIN)(?: CARD)?\s*)+(?:PURCHASES?|PAYMENTS?|DEBITS?|CREDITS?|WITHDRAWALS?|DEPOSITS?|TRANSACTIONS?|TRANSFERS?)?$|^(?:PURCHASE|WITHDRAWAL|DEPOSIT|PAYMENT|DEBIT|CREDIT|TRANSFER|FEE)$/i;

function describe(block: string) {
  const name = tag(block, "NAME") || tag(block, "EXTDNAME"), memo = tag(block, "MEMO"), check = tag(block, "CHECKNUM"), type = tag(block, "TRNTYPE");
  if (check && /^\D*$/.test(name + memo) && (type.toUpperCase() === "CHECK" || /^checks?(?: paid)?$/i.test(name)) && name.length < 12) return `CHECK ${check.replace(/^0+/, "")}`;
  if (!name) return memo || (type ? type.charAt(0) + type.slice(1).toLowerCase() : "");
  // Names stop at 32 letters, so the memo often repeats the name and finishes it.
  if (memo && memo.toLowerCase().startsWith(name.toLowerCase())) return memo;
  if (memo && generic.test(name)) return `${name} ${memo}`;
  return name;
}

export function readOfx(input: string): FileAccount[] {
  // Some banks wrap wording in CDATA. Escape it so "<" and "&" inside cannot be taken for tags.
  const text = input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inside: string) => inside.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\s+/g, " "));
  const bank = tag(text, "ORG") || null;
  const statements = [
    ...blocks(text, "STMTRS", "</BANKMSGSRS|</OFX>|$(?![\\s\\S])").map((block) => ({ block, card: false })),
    ...blocks(text, "CCSTMTRS", "</CREDITCARDMSGS|</OFX>|$(?![\\s\\S])").map((block) => ({ block, card: true })),
    // Some people use a brokerage's cash account as their checking account. Its cash entries count; trades do not.
    ...blocks(text, "INVSTMTRS", "</INVSTMTMSGS|</OFX>|$(?![\\s\\S])").filter((block) => /<STMTTRN>/i.test(block)).map((block) => ({ block, card: false })),
  ];
  if (!statements.length) {
    if (/<INVSTMTRS>/i.test(text)) throw new FileReadError("This file only has investment trades. Jarback works with checking, savings and credit card transactions.", "unsupported");
    const problem = tag(blocks(text, "STATUS", "</OFX>").find((block) => /<SEVERITY>\s*ERROR/i.test(block)) ?? "", "MESSAGE");
    throw new FileReadError(problem ? `Your bank’s file has an error instead of transactions: “${problem.slice(0, 140)}”. Try downloading it again.` : "That file doesn’t have any transactions in it. Try downloading it again with a wider date range.", "empty");
  }
  const cutOff = !/<\/OFX>\s*$/i.test(text);
  return statements.map(({ block, card }, index) => {
    const number = tag(block, "ACCTID").replace(/[^A-Za-z0-9*]/g, ""), last4 = /\d{4}$/.test(number) ? number.slice(-4) : null;
    const type = tag(block, "ACCTTYPE").toUpperCase();
    const subtype = card || type === "CREDITLINE" ? "card" as const : type === "SAVINGS" || type === "MONEYMRKT" || type === "CD" ? "savings" as const : "checking" as const;
    const entries = blocks(block, "STMTTRN", "</BANKTRANLIST|</INVBANKTRAN|<LEDGERBAL|</?CCSTMTRS|$(?![\\s\\S])").map((entry) => ({
      entry, type: tag(entry, "TRNTYPE"), amount: parseMoney(tag(entry, "TRNAMT"))?.value ?? null,
      date: parseStatementDate(tag(entry, "DTPOSTED")) ?? parseStatementDate(tag(entry, "DTUSER")) ?? tag(entry, "DTPOSTED"),
    }));
    // The format says negative is money out. A few banks have it backwards; their own labels give it away.
    const agree = entries.reduce((sum, { type: kind, amount }) => sum + (spends.test(kind) ? -Math.sign(amount ?? 0) : receives.test(kind) ? Math.sign(amount ?? 0) : 0), 0);
    const flip = agree < 0 ? -1 : 1;
    const seen = new Set<string>(), leftOut: { message: string; original: string }[] = [];
    const records: FileRecord[] = entries.flatMap(({ entry, amount, date }, at) => {
      if (cutOff && at === entries.length - 1 && !tag(entry, "TRNAMT")) { leftOut.push({ message: "Cut off partway through", original: originalText([tag(entry, "DTPOSTED"), describe(entry)]) }); return []; }
      const record = { date, amount: amount === null ? tag(entry, "TRNAMT") : amount * flip, description: describe(entry), memo: tag(entry, "MEMO"), check: tag(entry, "CHECKNUM"), id: tag(entry, "FITID") };
      // The bank's own ID, day and amount all match, so this is one transaction written twice.
      const same = JSON.stringify([record.id, date, record.amount]);
      if (record.id && seen.has(same)) { leftOut.push({ message: "Listed twice under the same bank ID", original: originalText([date, record.description, String(record.amount)]) }); return []; }
      seen.add(same);
      return [record];
    });
    const ledger = blocks(block, "LEDGERBAL", "<AVAILBAL|</STMTRS|</CCSTMTRS|$(?![\\s\\S])")[0] ?? "";
    const amount = parseMoney(tag(ledger, "BALAMT"))?.value;
    return buildAccount({
      key: `${subtype}:${number || index}`, label: accountLabel(subtype, last4), kind: subtype === "card" ? "card" : "bank", subtype, last4, bank,
      balance: amount === undefined ? null : { amount: subtype === "card" && amount ? -amount : amount, date: parseStatementDate(tag(ledger, "DTASOF")) },
    }, records, { leftOut, warnings: cutOff && index === statements.length - 1 ? ["This file stops before its end, so the last few transactions may be missing. Try downloading it again."] : [] });
  });
}
