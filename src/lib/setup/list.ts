import { billCatalog, findCatalog, newId, spendingCatalog, yearlyCatalog } from "./catalog";
import { parseAmount } from "./plan";
import { addMonths } from "./schedule";
import type { DraftBill, DraftSpending, DraftYearly, SetupAnswers } from "./types";

/** Turn a pasted list ("Rent 1450 due 1", "Gifts 600 yearly", or spreadsheet rows) into envelopes. */
export function readList(text: string, today: string): Pick<SetupAnswers, "bills" | "spending" | "yearly"> & { missed: string[] } {
  const result = { bills: [] as DraftBill[], spending: [] as DraftSpending[], yearly: [] as DraftYearly[], missed: [] as string[] };
  for (const raw of text.split(/\n+/)) {
    const line = raw.trim();
    if (!line) continue;
    const every = /\bquarterly\b|every (?:3|three) months/i.test(line) ? "quarter" as const : /twice a year|semi-?annual|every (?:6|six) months/i.test(line) ? "half" as const : "year" as const;
    const yearly = every !== "year" || /(?:\/|per |a |every )\s*(?:yr|year)\b|\byearly\b|\bannual(?:ly)?\b/i.test(line);
    const due = line.match(/(?:due|on)(?: on)?(?: the)? (\d{1,2})(?:st|nd|rd|th)?\b/i)?.[1] ?? "";
    const match = line.replace(/(?:due|on)(?: on)?(?: the)? \d{1,2}(?:st|nd|rd|th)?\b/i, "").replace(/every \d+ months/i, "").match(/^(.*?)[\s:,;|=\t-]*\$?\s*(\d[\d,]*(?:\.\d{1,2})?)(?!.*\d)/);
    const name = match?.[1].replace(/[\s:,;|=\t$-]+$/, "").trim(), amount = match?.[2].replace(/,/g, "");
    if (!name || !amount || parseAmount(amount) === null) { result.missed.push(line.slice(0, 60)); continue; }
    if (yearly) { const item = findCatalog(yearlyCatalog, name); result.yearly.push({ id: newId(), ...(item ? { key: item.key } : {}), name: name.slice(0, 60), amount, every, nextMonth: item?.month ? addMonths(today.slice(0, 7), (item.month - Number(today.slice(5, 7)) + 12) % 12 || 12) : "" }); continue; }
    const bill = findCatalog(billCatalog, name), spending = findCatalog(spendingCatalog, name);
    if (due || (bill && !spending)) result.bills.push({ id: newId(), ...(bill ? { key: bill.key } : {}), name: name.slice(0, 60), amount, dueDay: Number(due) >= 1 && Number(due) <= 31 ? String(Number(due)) : "" });
    else result.spending.push({ id: newId(), ...(spending ? { key: spending.key } : {}), name: name.slice(0, 60), amount });
  }
  return result;
}
