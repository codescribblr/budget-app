import { serialDate } from "./cells";
import { isoDate, parseStatementDate, type DateOrder } from "./dates";
import { parseMoney, type DecimalMark } from "./money";

/**
 * Second chances for values the strict readers refuse. Each repair says what it did, so the
 * person can check it. Anything not listed here is asked about, never guessed.
 */
export type DateRepair = "letters" | "no-year" | "bad-year" | "serial" | "timestamp" | "joined" | "extra-text";
const digits: Record<string, string> = { O: "0", o: "0", l: "1", I: "1", "|": "1", i: "1" };
const swapLetters = (text: string) => text.replace(/[OolI|i]/g, (letter) => digits[letter]);
const dayGap = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** The year that puts this day closest to its neighbors, or the latest one that is not in the future. */
export function nearestYear(month: number, day: number, near: string | null, today: string): string | null {
  const base = +(near ?? today).slice(0, 4), choices = [base - 1, base, base + 1].flatMap((year) => { const date = isoDate(year, month, day); return date ? [date] : []; });
  const past = choices.filter((date) => dayGap(date, today) < 4 || date <= today);
  if (!past.length) return null;
  return near ? past.reduce((a, b) => dayGap(b, near) < dayGap(a, near) ? b : a) : past[past.length - 1];
}

export function repairDate(input: string, context: { order?: DateOrder; near: string | null; today: string }): { date: string; how: DateRepair } | null {
  const { order, near, today } = context, text = input.trim().replace(/^["']|["']$/g, "");
  const possible = (date: string | null) => date && date >= "1990-01-01" && (date <= today || dayGap(date, today) < 4) ? date : null;
  const answer = (date: string | null, how: DateRepair) => { const good = possible(date); return good ? { date: good, how } : null; };
  if (/^\d{5}(?:\.\d+)?$/.test(text)) return answer(serialDate(Number(text)), "serial");
  if (/^1\d{9}(?:\d{3})?$/.test(text)) return answer(new Date(Number(text.slice(0, 10)) * 1000).toISOString().slice(0, 10), "timestamp");
  const joined = text.match(/^(\d{2})(\d{2})((?:19|20)\d{2})$/);
  if (joined) { const [, a, b, year] = joined, dayFirst = +a > 12 || (+b <= 12 && order === "dmy"); return answer(dayFirst ? isoDate(+year, +b, +a) : isoDate(+year, +a, +b), "joined"); }

  const numeric = text.match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{1,6}))?$/);
  if (numeric) {
    const dayFirst = +numeric[1] > 12 || (+numeric[2] <= 12 && order === "dmy");
    return answer(nearestYear(+numeric[dayFirst ? 2 : 1], +numeric[dayFirst ? 1 : 2], near, today), numeric[3] ? "bad-year" : "no-year");
  }
  const named = text.match(/^([a-z]{3,9})\.?[\s-]*(\d{1,2})$/i) ?? text.match(/^(\d{1,2})[\s-]*([a-z]{3,9})\.?$/i);
  if (named) {
    const read = parseStatementDate(`${named[1]} ${named[2]} 2024`);
    if (read) return answer(nearestYear(+read.slice(5, 7), +read.slice(8, 10), near, today), "no-year");
  }
  const inside = text.match(/(?:^|[^\d/-])(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-](?:\d{4}|\d{2}))(?![\d/-])/);
  if (inside && inside[1] !== text) return answer(parseStatementDate(inside[1], order), "extra-text");
  if (/\d/.test(text) && /^[\dOolI|i/.\s-]+$/.test(text) && swapLetters(text) !== text) {
    const swapped = swapLetters(text), read = possible(parseStatementDate(swapped, order)) ?? repairDate(swapped, context)?.date ?? null;
    return answer(read, "letters");
  }
  return null;
}

/** "1O.99", "l2.34", "12..34" and "1.2E+03" are all amounts someone or something mistyped. */
export function repairAmount(input: string, decimal?: DecimalMark): number | null {
  const text = input.trim();
  if (/^-?\d(?:\.\d+)?E[+-]?\d{1,2}$/i.test(text)) return Number(text);
  let fixed = text.replace(/^([-+(]*)S(?=\d)/, "$1$").replace(/([.,])\1+/g, "$1").replace(/(\d)\s+([.,]\d{2}\b)/, "$1$2").replace(/([.,])\s+(\d{2})$/, "$1$2");
  if (/\d/.test(fixed) && /^[-+($\s]*[\dOolI|i.,]+\)?-?$/.test(fixed)) fixed = swapLetters(fixed);
  const read = fixed === text ? null : parseMoney(fixed, decimal);
  return read && /[.,]\d{2}\)?-?$/.test(fixed) ? read.value : null;
}
