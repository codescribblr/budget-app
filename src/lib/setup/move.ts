import type { OldBudget, OldCategory, OldTransaction } from "@/lib/import/budget-apps/read";
import { billCatalog, everyMonths, findCatalog, newId, nextMonthNumber, spendingCatalog, yearlyCatalog } from "./catalog";
import { amountText, dollars } from "./plan";
import { addMonths, monthName, monthsBetween, ordinal } from "./schedule";
import { findPay, median, notIncome, payroll } from "./statement";
import type { DraftYearly, SetupAnswers, YearlyEvery } from "./types";

/**
 * Turns a budget from another app into a suggested one. It does not copy the old plan: it compares what
 * each category was planned at with what was really spent, and says why it suggests each change. This is
 * ordinary arithmetic in the browser. No AI reads the file.
 */
export type MoveList = "bills" | "spending" | "yearly" | "saving" | "leave";
export interface MoveRow {
  /** Becomes the envelope row's id, so history can find its envelope later. */
  id: string;
  list: MoveList;
  key?: string;
  name: string;
  /** Monthly, or the whole cost for something that comes once in a while. */
  amount: number;
  every: YearlyEvery;
  nextMonth: string;
  dueDay: number | null;
  /** The old categories this holds. More than one when several are combined. */
  from: string[];
  names: string[];
  planned: number | null;
  typical: number | null;
  held: number;
  uses: number;
  reason: string;
  /** Before combining, so one tap can put things back. */
  parts?: MoveRow[];
}
export interface MoveNote { title: string; body: string }
export interface MoveProposal { rows: MoveRow[]; notes: MoveNote[]; months: number; overspent: string[] }

const round = (value: number) => Math.round(value * 100) / 100;
const sum = (values: number[]) => round(values.reduce((total, value) => total + value, 0));
const upTo = (value: number, step: number) => Math.ceil(value / step - 0.001) * step;
const lastDay = (month: string) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
const ago = (month: string, today: string) => month.slice(0, 4) === today.slice(0, 4) ? monthName(month) : `${monthName(month)} ${month.slice(0, 4)}`;
/** "Insurance" says little without its group: Auto, Home or Health. */
const vague = /^(?:insurance|payment|maintenance|repairs?|registration|loan|tax(?:es)?|supplies|other|misc(?:ellaneous)?)$/i;
const telling = /auto|\bcar\b|vehicle|home|house|health|medical|\blife\b|\bpets?\b|student|child|\bkids?\b|school|business|work/i;
const savingWords = /saving|emergency|rainy|fund\b|down ?payment|goal|nest egg|invest|retire|\bira\b|new (?:car|house|home)|college|buffer|next month/i;
const emergencyWords = /emergency|rainy day/i;
export const cushionWords = /forgot|unexpected|\bbuffer\b|cushion|\bmisc/i;

function labelOf(category: OldCategory) {
  // Categories often start with an emoji. It stays in the old name, which is still matched when history comes over.
  const name = category.name.replace(/^[^\p{L}\p{N}($]+/u, "").trim() || category.name;
  return (vague.test(name) && telling.test(category.group ?? "") ? `${category.group!.replace(/^[^\p{L}\p{N}($]+/u, "").trim()} ${name.toLowerCase()}` : name).slice(0, 60);
}

/** Calendar months the file covers from start to finish, newest last. A half-finished month would look cheap. */
function wholeMonths(budget: OldBudget) {
  if (!budget.from || !budget.to) return [];
  const months: string[] = [], end = budget.asOf > budget.to ? budget.asOf : budget.to;
  for (let month = budget.from.slice(0, 7); month <= budget.to.slice(0, 7); month = addMonths(month, 1)) {
    if (month === budget.from.slice(0, 7) && +budget.from.slice(8) > 6) continue;
    if (end.slice(0, 7) === month && +end.slice(8, 10) < lastDay(month) - 1) continue;
    months.push(month);
  }
  return months;
}

interface Use { date: string; amount: number }
function usage(budget: OldBudget) {
  const uses = new Map<string, Use[]>();
  for (const row of budget.transactions) if (row.kind === "spend") for (const part of row.parts) {
    if (budget.categories.get(part.category)?.role !== "spend") continue;
    // Refunds bring the total back down.
    uses.set(part.category, [...(uses.get(part.category) ?? []), { date: row.date, amount: row.direction === "out" ? part.amount : -part.amount }]);
  }
  return uses;
}
function planOf(budget: OldBudget, key: string) {
  const now = budget.asOf.slice(0, 7), lines = budget.plan.filter((line) => line.category === key && (!line.month || line.month <= now)).sort((a, b) => (a.month ?? "").localeCompare(b.month ?? ""));
  const amounts = lines.slice(-4).map((line) => line.planned).filter((value): value is number => value !== null && value > 0);
  const latest = lines[lines.length - 1];
  // An old month's leftover is not money anyone has today.
  const current = latest?.available !== null && latest?.available !== undefined && latest.month !== null && monthsBetween(latest.month, now) <= 1;
  return { planned: amounts.length ? round(median(amounts)) : lines.length ? 0 : null, available: current ? latest.available! : null };
}

export function planMove(budget: OldBudget, today: string): MoveProposal {
  const months = wholeMonths(budget), recent = months.slice(-6), year = months.slice(-12), uses = usage(budget), overspent: string[] = [];
  const end = budget.to ?? budget.asOf;
  const rows = [...budget.categories.values()].filter((item) => item.role === "spend").map((item): MoveRow => {
    const all = uses.get(item.key) ?? [], { planned, available } = planOf(budget, item.key), name = labelOf(item), held = Math.max(0, round(available ?? 0));
    if (available !== null && available < -0.5) overspent.push(name);
    const monthly = (list: string[]) => list.map((month) => sum(all.filter((use) => use.date.startsWith(month)).map((use) => use.amount)));
    // Something that started partway through is judged from when it started, not averaged with the months before.
    const began = all[0]?.date.slice(0, 7) ?? "", running = new Set(all.map((use) => use.date.slice(0, 7))).size >= 3;
    const totals = monthly(running ? recent.filter((month) => month >= began) : recent), mean = totals.length ? sum(totals) / totals.length : 0, middle = totals.length ? median(totals) : 0;
    const spike = totals.length >= 4 && middle > 0 && Math.max(...totals) > middle * 3 && mean > middle * 1.4;
    // Too short for a whole month: use what is there and never stretch it.
    const typical = totals.length ? round(Math.max(0, spike ? (sum(totals) - Math.max(...totals)) / (totals.length - 1) : mean)) : all.length ? round(Math.max(0, sum(all.map((use) => use.amount)))) : null;
    const whole = year.length ? year : [end.slice(0, 7)], started = running ? whole.filter((month) => month >= began) : whole, span = started.length ? started : whole, since = span[0], latest = all.filter((use) => use.date.slice(0, 7) >= since && use.amount > 0);
    const active = new Set(latest.map((use) => use.date.slice(0, 7))), last = all[all.length - 1]?.date ?? "";
    const bill = findCatalog(billCatalog, name), spending = findCatalog(spendingCatalog, name), yearly = findCatalog(yearlyCatalog, name);
    const base = { id: newId(), name, every: "year" as const, nextMonth: "", dueDay: null, from: [item.key], names: [item.name], planned, typical: latest.length ? typical : null, held, uses: all.length };
    const row = (list: MoveList, amount: number, reason: string, more: Partial<MoveRow> = {}): MoveRow => ({ ...base, list, amount: round(amount), reason, ...more });

    const quiet = !last || monthsBetween(last.slice(0, 7), end.slice(0, 7)) >= 4;
    const hasMoney = held >= 1;
    if (!hasMoney && !latest.length && !planned) return row("leave", 0, last ? `Nothing since ${ago(last.slice(0, 7), today)}` : "Never used");
    if (!hasMoney && item.hidden && quiet) return row("leave", 0, "Hidden in your old budget");
    const yearTotal = sum(latest.map((use) => use.amount));
    if (!hasMoney && !planned && quiet && !yearly && yearTotal < 40) return row("leave", 0, `Only ${dollars(Math.max(0, yearTotal))} since ${ago(latest[0].date.slice(0, 7), today)}`);
    const isSaving = savingWords.test(name) || (/saving|goal/i.test(item.group ?? "") && !yearly);
    if (isSaving && active.size <= Math.max(1, span.length / 4) || (quiet && !yearly && !bill && !spending && (hasMoney || (planned ?? 0) > 0)))
      return row("saving", planned ?? 0, held ? `${dollars(held)} saved so far${planned ? `, adding about ${dollars(planned)} a month` : ""}` : planned ? `You were adding about ${dollars(planned)} a month` : "No plan for it yet");

    const often = active.size / span.length;
    // In a few months of files, a yearly bill looks like a small monthly one. Seen once and planned for just that month, or seen once and not again since, it is not monthly.
    const only = active.size === 1 && span.length >= 3 && span.length < 6 && yearTotal >= 40 ? [...active][0] : null, lines = budget.plan.filter((line) => line.category === item.key && line.month);
    const plannedOnce = lines.length >= 3 && lines.every((line) => ((line.planned ?? 0) > 0) === (line.month === only));
    const single = !!only && (plannedOnce || !spending && only < span[span.length - 1] && yearTotal > (planned ?? 0) * 2);
    // Something that shows up a few times a year is the classic budget-breaker, whatever it was filed under.
    if (yearly && often <= 0.6 || single || (span.length >= 6 && often <= 0.34 && latest.length > 0 && yearTotal >= 40 && !(bill && active.has(end.slice(0, 7)) && span.length < 9))) {
      if (!latest.length) return row("yearly", upTo((planned || held / 12) * 12, 5), planned ? `You were setting aside ${dollars(planned)} a month` : `${dollars(held)} saved so far`, { key: yearly?.key, nextMonth: yearly?.month ? nextMonthNumber(yearly.month, today) : "" });
      const cycle = findCycle(latest, span.length), when = [...active].sort(), once = when.length === 1 || cycle;
      const amount = cycle ? cycle.amount : yearTotal;
      return row("yearly", upTo(amount, 5), cycle ? `${dollars(cycle.amount)} every ${cycle.every === "half" ? "6" : "3"} months` : when.length === 1 ? `${dollars(yearTotal)} in ${ago(when[0], today)}${single && !yearly ? ", so we guessed it’s yearly" : ""}` : `${dollars(yearTotal)} over ${when.length} months of the past ${span.length >= 12 ? "year" : `${span.length} months`}`,
        { key: yearly?.key, every: cycle?.every ?? "year", nextMonth: cycle ? nextAfter(when[when.length - 1], cycle.every === "half" ? 6 : 3, today) : yearly?.month ? nextMonthNumber(yearly.month, today) : once ? nextAfter(when[0], 12, today) : "" });
    }
    const amounts = latest.slice(-6).map((use) => use.amount), newest = amounts.slice(-2);
    // Rent that went up last month is the new rent, whatever it was before.
    const usual = newest.length === 2 && Math.abs(newest[0] - newest[1]) < 0.01 ? newest[1] : amounts.length ? median(amounts) : 0;
    const steady = latest.length >= 2 && latest.length / active.size <= 1.25 && often >= 0.6 && amounts.filter((value) => Math.abs(value - usual) <= usual * 0.3).length >= amounts.length * 0.7;
    const fewCharges = !latest.length || latest.length / active.size <= 3;
    // A steady weekly amount is shopping. The same amount on about the same day each month is a bill.
    const days = latest.slice(-6).map((use) => +use.date.slice(8)), day = days.length ? median(days) : 0, sameDay = days.filter((value) => Math.min(Math.abs(value - day), 31 - Math.abs(value - day)) <= 4).length >= days.length * 0.7;
    if ((bill && !spending && fewCharges) || (!spending && steady && sameDay)) {
      const amount = latest.length ? (steady ? usual : typical || planned || 0) : planned ?? 0;
      return row("bills", amount || held, latest.length ? `About ${dollars(round(amount))}${steady && sameDay ? ` around the ${ordinal(day)}` : ""} each month${planned && Math.abs(planned - amount) > Math.max(5, amount * 0.1) ? `. You planned ${dollars(planned)}` : ""}` : `You planned ${dollars(planned ?? 0)}`, { key: bill?.key, dueDay: latest.length && sameDay && latest.length / active.size <= 1.5 ? day : null });
    }
    const known = typical !== null && recent.length >= 2 && latest.length > 0, suggested = known ? Math.max(5, upTo(typical!, 5)) : planned || upTo(typical ?? 0, 5), aside = spike ? ", not counting one unusually big month" : "";
    if (planned && known && Math.abs(typical! - planned) <= Math.max(10, planned * 0.1)) return row("spending", planned, "Your plan matches what you spend", { key: spending?.key });
    return row("spending", suggested, !known ? planned ? `You planned ${dollars(planned)}` : `${dollars(typical ?? 0)} spent so far` : planned ? `You planned ${dollars(planned)} but ${typical! > planned ? "usually spend" : "only spend"} about ${dollars(Math.round(typical!))}${aside}` : `You usually spend about ${dollars(Math.round(typical!))} a month${aside}`, { key: spending?.key });
  });

  const combined = combineAlike(rows);
  return { rows: sortRows(combined), notes: describe(combined, recent.length, overspent), months: months.length, overspent };
}
const listOrder: MoveList[] = ["bills", "spending", "yearly", "saving", "leave"];
const sortRows = (rows: MoveRow[]) => [...rows].sort((a, b) => listOrder.indexOf(a.list) - listOrder.indexOf(b.list) || b.amount - a.amount || a.name.localeCompare(b.name));

function nextAfter(month: string, step: number, today: string) {
  let next = month;
  while (next < today.slice(0, 7)) next = addMonths(next, step);
  return next === month ? addMonths(next, step) : next;
}
/** The same amount every three or six months: insurance, water, estimated taxes. */
function findCycle(uses: Use[], span: number): { every: YearlyEvery; amount: number } | null {
  if (uses.length < 2 || span < 6) return null;
  const middle = median(uses.map((use) => use.amount));
  if (uses.some((use) => Math.abs(use.amount - middle) > middle * 0.2)) return null;
  const gaps = uses.slice(1).map((use, index) => monthsBetween(uses[index].date.slice(0, 7), use.date.slice(0, 7)));
  const amount = round(uses[uses.length - 1].amount);
  if (gaps.every((gap) => gap >= 5 && gap <= 7)) return { every: "half", amount };
  return uses.length >= 3 && gaps.every((gap) => gap >= 2 && gap <= 4) ? { every: "quarter", amount } : null;
}

export function combineRows(rows: MoveRow[], name: string, list: "bills" | "spending", key?: string): MoveRow {
  const parts = [...rows].sort((a, b) => b.amount - a.amount), add = (pick: (row: MoveRow) => number | null) => rows.some((row) => pick(row) !== null) ? sum(rows.map((row) => pick(row) ?? 0)) : null;
  const planned = add((row) => row.planned), typical = add((row) => row.typical), shows = !!planned && typical !== null && Math.abs(planned - typical) > Math.max(10, planned * 0.1);
  return { id: newId(), list, key, name, amount: list === "spending" ? upTo(sum(rows.map((row) => row.amount)), 5) : sum(rows.map((row) => row.amount)), every: "year", nextMonth: "", dueDay: null, from: parts.flatMap((row) => row.from), names: parts.flatMap((row) => row.names),
    planned, typical, held: sum(rows.map((row) => row.held)), uses: rows.reduce((total, row) => total + row.uses, 0), reason: `Combines ${listNames(parts.map((row) => row.name))}${shows ? `. You planned ${dollars(planned)} and spend about ${dollars(Math.round(typical))}` : ""}`, parts };
}
const monthlyOf = (row: MoveRow) => row.list === "yearly" ? row.amount / everyMonths[row.every] : row.list === "leave" ? 0 : row.amount;
/** Someone folding one row into another. The row they chose keeps its name and kind. */
export function joinRows(target: MoveRow, row: MoveRow): MoveRow {
  const parts = [...(target.parts ?? [target]), ...(row.parts ?? [row])], add = (pick: (item: MoveRow) => number | null) => pick(target) === null && pick(row) === null ? null : round((pick(target) ?? 0) + (pick(row) ?? 0));
  return { ...target, id: newId(), amount: round(target.amount + monthlyOf(row) * (target.list === "yearly" ? everyMonths[target.every] : 1)), from: [...target.from, ...row.from], names: [...target.names, ...row.names],
    planned: add((item) => item.planned), typical: add((item) => item.typical), held: round(target.held + row.held), uses: target.uses + row.uses, reason: `Combines ${listNames(parts.map((item) => item.name))}`, parts };
}
/** Changing what a row is for keeps its cost: $50 a month is $600 a year. */
export function moveTo(row: MoveRow, list: MoveList): MoveRow {
  if (list === row.list) return row;
  const monthly = row.list === "leave" ? row.typical ?? row.planned ?? 0 : monthlyOf(row);
  return { ...row, list, amount: list === "yearly" ? upTo(monthly * 12, 5) : list === "leave" ? row.amount : round(Math.ceil(monthly * 100 - 0.001) / 100), every: "year", nextMonth: list === "yearly" ? row.nextMonth : "", dueDay: list === "bills" ? row.dueDay : null,
    ...(list === "yearly" || row.list === "yearly" || list === "saving" ? { key: undefined } : {}) };
}
export const listNames = (names: string[], most = 4) => {
  const shown = names.slice(0, most), more = names.length - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  return shown.length < 3 ? shown.join(" and ") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
};
/** Several small envelopes for one kind of spending are hard to keep up with. Larger ones stay apart. */
function combineAlike(rows: MoveRow[]): MoveRow[] {
  let result = rows;
  const merge = (list: "bills" | "spending", pick: (row: MoveRow) => boolean, name: string, least: number, key?: string) => {
    const found = result.filter((row) => row.list === list && pick(row));
    if (found.length >= least) result = [...result.filter((row) => !found.includes(row)), combineRows(found, name, list, key)];
  };
  merge("bills", (row) => row.key === "streaming" && row.amount < 60, "Subscriptions", 2, "streaming");
  for (const item of spendingCatalog) {
    const same = result.filter((row) => row.list === "spending" && row.key === item.key).sort((a, b) => b.amount - a.amount);
    // Two large envelopes of the same kind were probably kept apart on purpose.
    const small = same.filter((row, index) => index === 0 || row.amount < 75);
    if (small.length > 1) merge("spending", (row) => small.includes(row), small[0].amount >= 75 ? small[0].name : item.name, 2, item.key);
  }
  merge("spending", (row) => !row.key && row.amount <= 15 && row.held < 50, "Everything else", 3);
  return result;
}

function describe(rows: MoveRow[], months: number, overspent: string[]): MoveNote[] {
  const notes: MoveNote[] = [], gap = (row: MoveRow) => (row.typical ?? 0) - (row.planned ?? 0);
  const plain = rows.flatMap((row) => row.parts ?? [row]);
  if (months >= 2) {
    const over = plain.filter((row) => row.list === "spending" && row.planned && row.typical !== null && gap(row) > Math.max(10, row.planned * 0.1)).sort((a, b) => gap(b) - gap(a));
    if (over.length) notes.push({ title: `You spend about ${dollars(Math.round(sum(over.map(gap))))} more a month than you planned`, body: `Mostly on ${listNames(over.map((row) => row.name), 3)}. We used what you really spend, so the plan holds up.` });
    const under = plain.filter((row) => row.list === "spending" && row.planned && row.typical !== null && gap(row) < -Math.max(10, row.planned * 0.1)), freed = -sum(under.map(gap));
    if (freed >= 25) notes.push({ title: `About ${dollars(Math.round(freed))} a month was planned but not spent`, body: `You could give it another job. It was in ${listNames(under.map((row) => row.name), 3)}.` });
  }
  const yearly = rows.filter((row) => row.list === "yearly" && row.amount > 0);
  if (yearly.length) notes.push({ title: `${yearly.length} ${yearly.length === 1 ? "cost comes" : "costs come"} up only once in a while`, body: `${listNames(yearly.map((row) => row.name), 3)}. We’ll set aside a little each month so ${yearly.length === 1 ? "it isn’t a surprise" : "they aren’t surprises"}.` });
  const merged = rows.filter((row) => row.parts);
  if (merged.length) notes.push({ title: `${merged.reduce((total, row) => total + row.from.length, 0)} small categories became ${merged.length}`, body: "Fewer envelopes are easier to keep up with. You can split any of them back out." });
  const left = rows.filter((row) => row.list === "leave");
  if (left.length) notes.push({ title: `${left.length} old ${left.length === 1 ? "category isn’t" : "categories aren’t"} coming along`, body: "You haven’t used them lately. Their past transactions still can." });
  if (overspent.length) notes.push({ title: `${overspent.length} ${overspent.length === 1 ? "category was" : "categories were"} overspent`, body: `${listNames(overspent, 3)} ${overspent.length === 1 ? "starts" : "start"} at $0 instead of below it.` });
  return notes;
}

/** Where a row's money and history go once it is an envelope. */
const planKey = (row: MoveRow, emergency: string | null) => row.list === "bills" ? `bill:${row.id}` : row.list === "yearly" ? `yearly:${row.id}` : row.id === emergency ? "save:emergency" : `spend:${row.id}`;
const isEmpty = (row: MoveRow) => row.list === "leave" || (row.amount <= 0 && row.held <= 0);

/** Put the accepted rows into the form. Coming back and choosing again replaces what this added before. */
export function applyMove(answers: SetupAnswers, budget: OldBudget, chosen: MoveRow[], today: string, options: { history: boolean }): SetupAnswers {
  const before = new Set((answers.move?.links ?? []).map((link) => link.key.split(":")[1])), rows = chosen.filter((row) => !isEmpty(row));
  const ids = new Set(rows.map((row) => row.id)), old = <T extends { id: string; origin?: string }>(list: T[]) => list.filter((row) => row.origin !== "app" && !before.has(row.id) && !ids.has(row.id));
  const origin = "app" as const, emergency = rows.find((row) => row.list === "saving" && emergencyWords.test(row.name)) ?? null;
  const keyed = (row: MoveRow) => row.key ? { key: row.key } : {};
  const typedAccounts = answers.accounts.some((row) => row.origin === "you" && row.balance.trim()), typedCards = answers.cards.some((row) => row.origin === "you" && row.name.trim()), typedIncome = answers.income.some((row) => row.origin === "you" && row.amount.trim());
  const places = placeAccounts(budget, rows);
  const pay = typedIncome ? [] : findIncome(budget, today);
  const next: SetupAnswers = {
    ...answers, path: "move", household: { ...answers.household },
    bills: [...old(answers.bills), ...rows.filter((row) => row.list === "bills").map((row) => ({ id: row.id, ...keyed(row), name: row.name, amount: amountText(row.amount), dueDay: row.dueDay ? String(row.dueDay) : "", origin }))],
    spending: [...old(answers.spending), ...rows.filter((row) => row.list === "spending" || (row.list === "saving" && row !== emergency)).map((row) => ({ id: row.id, ...(row.list === "saving" ? { key: "saving" } : keyed(row)), name: row.name, amount: amountText(row.amount), origin }))],
    yearly: [...old(answers.yearly), ...rows.filter((row) => row.list === "yearly").map((row): DraftYearly => ({ id: row.id, ...keyed(row), name: row.name, amount: amountText(row.amount), every: row.every, nextMonth: row.nextMonth, origin }))],
    accounts: typedAccounts || !places.accounts.length ? answers.accounts : places.accounts,
    cards: typedCards || !places.cards.length ? answers.cards : places.cards,
    income: pay.length ? pay : answers.income,
    savings: { ...answers.savings, emergency: emergency ? amountText(emergency.amount) : answers.savings.emergency, cushion: rows.some((row) => cushionWords.test(row.name)) ? "0" : answers.savings.cushion },
    held: {}, funding: {},
    move: { app: budget.app, files: budget.files.map((name) => name.slice(0, 200)).slice(0, 40), from: budget.from, to: budget.to, count: budget.transactions.length, history: options.history && budget.transactions.length > 0, before: budget.categories.size,
      links: rows.flatMap((row) => row.from.map((name) => ({ old: name.slice(0, 220), key: planKey(row, emergency?.id ?? null) }))).slice(0, 600), accounts: [] },
  };
  for (const row of rows) if (row.held > 0) next.held![planKey(row, emergency?.id ?? null)] = amountText(row.held);
  for (const card of next.cards) if (places.cardMoney.has(card.id)) next.held![`card:${card.id}`] = amountText(places.cardMoney.get(card.id)!);
  next.move!.accounts = [...next.accounts, ...next.cards].flatMap((row) => { const found = budget.accounts.find((item) => item.name.slice(0, 60).toLowerCase() === row.name.trim().toLowerCase()); return found ? [{ old: found.name.slice(0, 200), row: row.id }] : []; }).slice(0, 100);
  if (next.cards.length) next.noCards = false;
  const has = (...keys: string[]) => rows.some((row) => keys.includes(row.key ?? "")), home = next.household;
  if (home.home === null) home.home = has("mortgage", "property-tax", "hoa") ? "own" : has("rent") ? "rent" : null;
  if (home.car === null && has("gas", "car-insurance", "car-insurance-yearly", "car-payment", "car-repairs", "registration")) home.car = true;
  if (home.pets === null && has("pets", "vet")) home.pets = true;
  if (!home.kids && has("childcare", "kids", "baby", "school")) home.kids = 1;
  return next;
}

function placeAccounts(budget: OldBudget, rows: MoveRow[]) {
  const live = budget.accounts.filter((item) => !item.closed && item.type !== "tracking"), assigned = rows.some((row) => row.held > 0), origin = "app" as const, cardMoney = new Map<string, number>();
  // When every dollar already had a category, savings are spoken for by those envelopes, not by the account.
  const accounts = live.filter((item) => item.type !== "card").slice(0, 12).map((item) => ({ id: newId(), name: item.name.slice(0, 60), type: item.type as "checking" | "savings" | "cash", balance: item.balance === null ? "" : amountText(item.balance), purpose: item.type === "savings" && !assigned ? "emergency" as const : "everyday" as const, origin, check: item.balance !== null }));
  const cards = live.filter((item) => item.type === "card").slice(0, 12).map((item) => {
    const line = [...budget.categories.values()].find((entry) => entry.cardPayment && entry.name.toLowerCase() === item.name.toLowerCase()), ready = line ? Math.max(0, planOf(budget, line.key).available ?? 0) : null, owed = item.balance;
    const payoff = owed === null || ready === null ? null : ready >= owed - Math.max(5, owed * 0.05) ? "full" as const : "carry" as const, id = newId();
    if (payoff === "carry" && ready) cardMoney.set(id, round(ready));
    return { id, name: item.name.slice(0, 60), owed: owed === null ? "" : amountText(owed), limit: "", payoff, payment: "", dueDay: "", origin, check: owed !== null };
  });
  return { accounts, cards, cardMoney };
}

function findIncome(budget: OldBudget, today: string) {
  const end = budget.to ?? budget.asOf, deposits = new Map<string, { name: string; lines: OldTransaction[]; sure: boolean }>();
  for (const row of budget.transactions) {
    if (row.kind !== "income" || row.direction !== "in" || monthsBetween(row.date.slice(0, 7), end.slice(0, 7)) > 4) continue;
    const category = row.parts[0] ? budget.categories.get(row.parts[0].category)?.name ?? "" : "", sure = payroll.test(row.payee) || /pay ?(?:check|day)|salary|wages/i.test(`${row.payee} ${category}`);
    if (!sure && notIncome.test(`${row.payee} ${category}`)) continue;
    const entry = deposits.get(row.payee.toLowerCase()) ?? { name: row.payee.slice(0, 60) || "Income", lines: [], sure: false };
    entry.lines.push(row); entry.sure ||= sure;
    deposits.set(row.payee.toLowerCase(), entry);
  }
  // Pay that stopped a while ago is an old job.
  const still = [...deposits.values()].filter((entry) => monthsBetween(entry.lines[entry.lines.length - 1].date.slice(0, 7), end.slice(0, 7)) <= 1);
  return findPay(still, today).map((row) => ({ id: newId(), name: row.name, amount: amountText(row.amount), frequency: row.frequency, nextDate: row.nextDate, varies: row.varies, origin: "app" as const, ...(row.sure ? {} : { check: true }) }));
}
