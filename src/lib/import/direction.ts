import { commaDecimals, parseMoney } from "./files/money";

/**
 * Which way did the money go? Checking accounts usually write spending as a negative number and
 * many cards write it as a positive one, so the sign alone is not enough. Everything the file
 * says is weighed: running balances, type columns, wording, then which sign is more common.
 */
export type AccountKind = "bank" | "card" | null;
export type SignConvention = "positive_is_expense" | "positive_is_income";
export type Direction = "in" | "out";

const typeIn = /\b(CREDITS?|CR|INCOME|DEPOSITS?|DEP|DSLIP|REFUND(?:ED)?|RETURNS?|REVERSAL|MONEY IN|PAID IN|RECEIVED|INFLOW|DIVIDEND|INTEREST|PAYROLL|DIRECT ?DEP)\b/;
const typeOut = /\b(DEBITS?|DR|DB|EXPENSES?|WITHDRAWALS?|WITHDRAW|PURCHASES?|SALES?|FEES?|CHARGES?|MONEY OUT|PAID OUT|SENT|OUTFLOW|CHECKS?|CHECK PAID|POS|ATM|SPENT)\b/;

/** Reads one cell of a "Type" column. Null means it does not say, which is common for "Payment" and "Transfer". */
export function typeDirection(value: string | null | undefined, kind: AccountKind = null): Direction | null {
  const plain = value?.trim().toUpperCase() ?? "";
  if (plain === "+") return "in";
  if (plain === "-") return "out";
  const text = plain.replace(/[^A-Z]+/g, " ").trim();
  if (!text) return null;
  if (/\b(REFUND(?:ED)?|RETURNS?|REVERSAL|CREDIT VOUCHER)\b/.test(text)) return "in";
  const debitCard = /\bDEBIT CARD\b/.test(text), rest = text.replace(/\b(?:CREDIT|DEBIT) CARD\b/g, " ");
  const money = typeIn.test(rest), spent = typeOut.test(rest);
  if (money !== spent) return money ? "in" : "out";
  if (money && spent) return null;
  if (debitCard) return "out";
  return kind === "card" && /\bPAYMENTS?\b/.test(rest) ? "in" : null;
}

const wordsIn = /\bPAYROLL\b|\bDIR(?:ECT)? ?DEP|\bSALARY\b|\bPAYCHECK\b|\bDEPOSIT\b|\bREFUND\b|INTEREST (?:PAID|EARNED|PAYMENT|CREDIT)|THANK YOU|PAYMENT RECEIVED|CASH ?BACK|\bTAX REF|MOBILE DEP|ZELLE (?:PAYMENT )?FROM|TRANSFER FROM|\bSSA TREAS|\bVA BENEF/;
const wordsOut = /\bPURCHASE\b|\bWITHDRA?WA?L\b|\bPOS (?:DEBIT|PURCHASE)|\bCHECK #?\d+|OVERDRAFT|\b(?:SERVICE|LATE|ANNUAL|MONTHLY|MAINTENANCE|FOREIGN TRANSACTION) (?:FEE|CHARGE)|ZELLE (?:PAYMENT )?TO\b|TRANSFER TO\b|AMAZON|AMZN|WAL-?MART|\bTARGET\b|COSTCO|KROGER|SAFEWAY|PUBLIX|\bALDI\b|TRADER JOE|WHOLE ?FOODS|WHOLEFDS|STARBUCKS|DUNKIN|MCDONALD|CHIPOTLE|TACO BELL|CHICK-?FIL|SUBWAY|DOORDASH|GRUBHUB|\bUBER\b|\bLYFT\b|SHELL|EXXON|CHEVRON|CIRCLE K|7-?ELEVEN|WALGREENS|\bCVS\b|HOME DEPOT|LOWE'?S|BEST BUY|NETFLIX|SPOTIFY|HULU|COMCAST|XFINITY|VERIZON|T-?MOBILE|AT&T|GEICO|PROGRESSIVE|STATE FARM|ELECTRIC|WATER|\bRENT\b|MORTGAGE|GROCER|RESTAURANT|PHARMACY|COFFEE|PIZZA/;
/** Wording that nearly always means one direction, whatever the bank. */
export function describedDirection(description: string): Direction | null {
  const text = description.toUpperCase();
  if (wordsIn.test(text)) return "in";
  return wordsOut.test(text) ? "out" : null;
}

export interface SignRow { amount: number; description?: string; type?: string | null; balance?: number | null }
export interface SignReading { convention: SignConvention; sure: boolean }

/** +1 when a positive amount raises the running balance, -1 when it lowers it, 0 when there is no pattern. */
export function balancePattern(rows: { amount: number; balance?: number | null }[]): 1 | -1 | 0 {
  const tally = { up: 0, down: 0, upReversed: 0, downReversed: 0 };
  let steps = 0;
  for (let index = 1; index < rows.length; index++) {
    const before = rows[index - 1], now = rows[index];
    if (before.balance == null || now.balance == null || !before.amount || !now.amount) continue;
    steps++;
    const near = (a: number, b: number) => Math.abs(a - b) < 0.006;
    const change = now.balance - before.balance;
    if (near(change, now.amount)) tally.up++;
    if (near(change, -now.amount)) tally.down++;
    if (near(-change, before.amount)) tally.upReversed++;
    if (near(-change, -before.amount)) tally.downReversed++;
  }
  if (steps < 2) return 0;
  const up = Math.max(tally.up, tally.upReversed), down = Math.max(tally.down, tally.downReversed);
  const best = Math.max(up, down);
  return best / steps < 0.7 || up === down ? 0 : up > down ? 1 : -1;
}

export function detectSigns(input: SignRow[], kind: AccountKind): SignReading {
  const rows = input.filter((row) => row.amount);
  const answer = (score: number, sure: boolean): SignReading => ({ convention: score > 0 ? "positive_is_income" : "positive_is_expense", sure });
  const positive = rows.filter((row) => row.amount > 0).length, negative = rows.length - positive;

  // What the file says about individual rows. Positive score: positive amounts are money coming in.
  let score = 0, spoke = 0;
  for (const row of rows) {
    const type = typeDirection(row.type, kind), words = describedDirection(row.description ?? "");
    const said = (type === "in" ? 3 : type === "out" ? -3 : 0) + (words === "in" ? 2 : words === "out" ? -2 : 0);
    if (!said) continue;
    score += said * Math.sign(row.amount); spoke += Math.abs(said);
  }
  const clear = spoke >= 2 && Math.abs(score) / spoke >= 0.5;

  // A running balance proves how the amounts add up. On a card the balance is what is owed.
  const pattern = balancePattern(input);
  if (pattern) {
    // The balance and the account disagree with what the rows plainly say: the file may belong to another kind of account.
    if (kind && clear && Math.sign(score) !== (kind === "bank" ? pattern : -pattern)) return answer(score, false);
    const bank = kind === "bank" || (kind === null && !(clear && Math.sign(score) !== pattern));
    return answer(bank ? pattern : -pattern, true);
  }
  if (clear) return answer(score, true);
  // Bank accounts write money out as negative. When nearly everything is positive, that may be a card's file, so ask.
  if (negative && kind === "bank") return negative * 4 >= rows.length ? answer(1, negative >= positive) : answer(-1, false);
  if (negative !== positive) return answer(negative - positive, Math.max(negative, positive) >= 2 * Math.min(negative, positive) && rows.length >= 3 && !(kind === "bank" && !negative));
  return answer(kind === "card" ? -1 : 1, false);
}

/** Which of these columns is the running balance of the other? Works without any headers. */
export function findBalanceColumn(rows: string[][], columns: number[]): { amount: number; balance: number } | null {
  if (rows.length < 3) return null;
  const decimal = commaDecimals(columns.flatMap((column) => rows.map((row) => row[column])));
  const read = (column: number) => rows.map((row) => parseMoney(row[column], decimal)?.value ?? null);
  for (const balance of [...columns].reverse()) for (const amount of columns) {
    if (balance === amount) continue;
    const amounts = read(amount), balances = read(balance);
    if (balancePattern(amounts.map((value, index) => ({ amount: value ?? 0, balance: balances[index] })))) return { amount, balance };
  }
  return null;
}
