/** Dates as banks write them, read as the calendar day shown. Time zones never move a transaction. */
export type DateOrder = "mdy" | "dmy";

const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthOf = (word: string) => months.indexOf(word.slice(0, 3).toLowerCase()) + 1;
const monthWord = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const numeric = /^(\d{1,2})\s*([/.\-' ])\s*(\d{1,2})\s*[/.\-' ]\s*(\d{4}|\d{2})$/;
const nameFirst = new RegExp(`^(${monthWord})[\\s\\-/]*(\\d{1,2})(?:st|nd|rd|th)?[\\s,\\-/]+(\\d{4}|\\d{2})$`, "i");
const dayFirstName = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-/]*(${monthWord})[\\s,\\-/]*(\\d{4}|\\d{2})$`, "i");

const clean = (text: string) => text.trim().replace(/^["']|["']$/g, "")
  .replace(/^(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\.?,?\s+/i, "")
  .replace(/(?:T|,?\s+)\d{1,2}:\d{2}.*$/, "").trim();
const fullYear = (text: string) => text.length === 4 ? Number(text) : Number(text) + (Number(text) >= 70 ? 1900 : 2000);

export function isoDate(year: number, month: number, day: number): string | null {
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseStatementDate(value: string | null | undefined, order?: DateOrder): string | null {
  const text = value ? clean(value) : "";
  if (!text) return null;
  let found = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/) ?? text.match(/^((?:19|20)\d{2})(\d{2})(\d{2})(?:\d{4,6})?(?:\.\d+)?(?:\[.*\])?$/);
  if (found) return isoDate(+found[1], +found[2], +found[3]);
  found = text.match(numeric);
  if (found) {
    const first = +found[1], second = +found[3], year = fullYear(found[4]);
    // Dots are the European style. Slashes and dashes are month first unless the file shows otherwise.
    const dayFirst = first > 12 ? true : second > 12 ? false : order ? order === "dmy" : found[2] === ".";
    return dayFirst ? isoDate(year, second, first) : isoDate(year, first, second);
  }
  found = text.match(nameFirst);
  if (found) return isoDate(fullYear(found[3]), monthOf(found[1]), +found[2]);
  found = text.match(dayFirstName);
  if (found) return isoDate(fullYear(found[3]), monthOf(found[2]), +found[1]);
  return null;
}

/** Look down the whole column: one "25/12" settles what "03/04" means. */
export function dateOrder(values: (string | null | undefined)[]): DateOrder | undefined {
  let dmy = 0, mdy = 0;
  for (const value of values) {
    const found = value ? clean(value).match(numeric) : null;
    if (!found) continue;
    if (+found[1] > 12 && +found[3] <= 12) dmy++;
    else if (+found[3] > 12 && +found[1] <= 12) mdy++;
  }
  return dmy > mdy ? "dmy" : mdy > 0 ? "mdy" : undefined;
}
