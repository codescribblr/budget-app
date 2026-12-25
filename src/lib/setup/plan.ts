import { calculateStreamMonthlyNet, getActualPaychecksPerYear } from "@/lib/income-calculations";
import { cents } from "@/lib/new-look";
import type { IncomeStream } from "@/lib/types";
import { everyMonths, spendingCatalog, yearlyCatalog } from "./catalog";
import { addMonths, isMonth, monthName, monthsBetween, nextDueDate, ordinal, parseDay, upcomingPayday } from "./schedule";
import type { DraftIncome, DraftYearly, PlanEnvelope, SavingsKey, SetupAnswers, SetupPlan } from "./types";

/** People type "$1,200". Anything that is not clearly an amount stays unread rather than guessed at. */
export function parseAmount(value: string | null | undefined): number | null {
  const text = (value ?? "").replace(/[$,\s]/g, "");
  if (!/^-?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) return null;
  const amount = Number(text);
  return Number.isFinite(amount) && Math.abs(amount) <= 9_999_999 ? Math.round(amount * 100) / 100 : null;
}
const positive = (value: string | null | undefined) => Math.max(0, parseAmount(value) ?? 0);
const sum = (values: number[]) => values.reduce((total, value) => total + cents(value), 0) / 100;
const down = (value: number, step: number) => Math.floor(value / step) * step;

export const annualIncome = (row: DraftIncome) =>
  Math.round(positive(row.amount) * getActualPaychecksPerYear(row.frequency) * 100) / 100;
/** Two paychecks a month for every-two-weeks pay; the two extra paychecks a year are a bonus. */
export const includesExtraPaychecks = (row: DraftIncome) => row.frequency !== "bi-weekly";
export function monthlyIncome(rows: DraftIncome[]) {
  return Math.round(rows.reduce((total, row) => total + calculateStreamMonthlyNet({
    annual_income: annualIncome(row), pay_frequency: row.frequency, tax_rate: 0,
    include_extra_paychecks: includesExtraPaychecks(row), pre_tax_deduction_items: [], include_in_budget: true,
  } as unknown as IncomeStream), 0) * 100) / 100;
}

/** Spread a yearly cost over the months left before it is due, or over its whole cycle. */
export function yearlyPace(row: DraftYearly, today: string, held = 0) {
  const amount = positive(row.amount), cycle = everyMonths[row.every], usual = amount / cycle;
  if (!isMonth(row.nextMonth)) return { monthly: Math.ceil(usual), usual: Math.ceil(usual), months: cycle, catchUp: false, due: null };
  let due = row.nextMonth;
  while (monthsBetween(today.slice(0, 7), due) < 0) due = addMonths(due, cycle);
  const months = Math.max(1, monthsBetween(today.slice(0, 7), due));
  // Money already in the envelope counts toward the next one, so someone on track is not asked to catch up.
  const needed = Math.ceil(Math.max(0, amount - held) / Math.min(months, cycle));
  const catchUp = months < cycle && (!held || needed > Math.ceil(usual));
  return { monthly: catchUp || !held ? needed : Math.ceil(usual), usual: Math.ceil(usual), months, catchUp, due };
}

const topBills = /rent|mortgage|house payment/i;
const essentials: Record<string, number> = { groceries: 2, gas: 3, transit: 3, medicine: 4, household: 4, baby: 3, fun: 7, "eating-out": 7, coffee: 7 };
export const savingsKey = (key: SavingsKey) => `save:${key}`;

/**
 * Turns answers into envelopes. This is ordinary arithmetic: AI never sets an amount here, and
 * the same answers always give the same plan.
 */
export function buildPlan(answers: SetupAnswers, today: string, options: { yearlyEnvelopes: boolean }): SetupPlan {
  const income = monthlyIncome(answers.income);
  // An envelope that already holds money is kept even when nothing more is planned for it.
  const heldIn = (key: string) => positive(answers.held?.[key]);
  const bills: PlanEnvelope[] = answers.bills.filter((row) => (positive(row.amount) > 0 || heldIn(`bill:${row.id}`) > 0) && row.name.trim()).map((row) => {
    const day = parseDay(row.dueDay);
    return {
      key: `bill:${row.id}`, group: "bills", name: row.name.trim(), monthly: positive(row.amount), origin: row.origin ?? "you",
      priority: topBills.test(row.name) ? 1 : 2, type: "monthly_expense", opening: 0,
      ...(day ? { dueDay: day, dueDate: nextDueDate(day, today) } : {}),
      notes: day ? `Due on the ${ordinal(day)} of each month.` : "Add the due date when you know it.",
      detail: day ? `Due the ${ordinal(day)}` : "Due date not set",
    };
  });
  bills.sort((a, b) => (a.dueDay ?? 99) - (b.dueDay ?? 99));

  const everyday: PlanEnvelope[] = answers.spending.filter((row) => (positive(row.amount) > 0 || heldIn(`spend:${row.id}`) > 0) && row.name.trim()).map((row) => ({
    key: `spend:${row.id}`, group: row.key === "saving" ? "savings" : "everyday", name: row.name.trim(), monthly: positive(row.amount), origin: row.origin ?? "you",
    priority: row.key === "saving" ? 6 : essentials[row.key ?? ""] ?? 5, type: "monthly_expense", opening: 0,
    notes: row.origin === "guess" ? "This started as a guess from setup. Change it after you’ve tracked a month of spending." : "",
  }));

  const yearly: PlanEnvelope[] = answers.yearly.filter((row) => (positive(row.amount) > 0 || heldIn(`yearly:${row.id}`) > 0) && row.name.trim()).map((row) => {
    const amount = positive(row.amount), pace = yearlyPace(row, today, heldIn(`yearly:${row.id}`));
    const annual = Math.round(amount * (12 / everyMonths[row.every]) * 100) / 100;
    const saver = options.yearlyEnvelopes && !pace.catchUp;
    const dollars = `$${amount.toLocaleString("en-US")}`;
    const due = pace.due ? `${monthName(pace.due)} ${pace.due.slice(0, 4)}` : null;
    return {
      key: `yearly:${row.id}`, group: "yearly", name: row.name.trim(), monthly: saver ? Math.round(annual / 12 * 100) / 100 : pace.monthly,
      origin: row.origin ?? "you", priority: 5, type: saver ? "accumulation" : "monthly_expense", ...(saver ? { annual } : {}), opening: 0,
      ...(pace.due ? { dueDate: `${pace.due}-01` } : {}),
      notes: `${dollars} ${due ? `due in ${due}` : `every ${everyMonths[row.every]} months`}. Let this envelope build up until you need it.${
        pace.catchUp && pace.usual < pace.monthly ? ` After ${due}, $${pace.usual} a month is enough.` : ""}`,
      detail: due ? `${dollars} by ${due}` : `${dollars} over ${everyMonths[row.every]} months`,
    };
  });

  const carried = answers.noCards ? [] : answers.cards.filter((card) => card.payoff === "carry" && positive(card.owed) > 0);
  const base = sum([...bills, ...everyday, ...yearly].map((row) => row.monthly)) + sum(carried.map((card) => positive(card.payment)));
  const spread = spreadLeftover(answers, Math.max(0, Math.round((income - base) * 100) / 100), income, carried.length > 0);
  const smallest = [...carried].sort((a, b) => positive(a.owed) - positive(b.owed))[0];
  const debt: PlanEnvelope[] = carried.map((card) => {
    const day = parseDay(card.dueDay), extra = card === smallest ? spread.debt : 0;
    const minimum = positive(card.payment);
    return {
      key: `card:${card.id}`, group: "debt", name: `Pay off ${card.name.trim() || "credit card"}`, monthly: sum([minimum, extra]),
      origin: "you", priority: 2, type: "monthly_expense", opening: 0, minimum,
      ...(day ? { dueDay: day, dueDate: nextDueDate(day, today) } : {}),
      notes: `${day ? `Payment due on the ${ordinal(day)}. ` : ""}Your minimum is $${minimum}. Anything above that pays the balance down faster.`,
      detail: extra > 0 ? `$${minimum} payment + $${extra} extra` : day ? `Due the ${ordinal(day)}` : undefined,
    };
  });

  const savings: PlanEnvelope[] = [];
  const saved = (purpose: "emergency" | "other") => answers.accounts.filter((row) => row.type === "savings" && row.purpose === purpose);
  const emergencyOpening = sum(saved("emergency").map((row) => positive(row.balance)));
  const goalName = answers.savingFor.trim();
  const other = saved("other");
  const goalAccount = goalName ? other.find((row) => row.goal?.trim().toLowerCase() === goalName.toLowerCase()) : undefined;
  if (emergencyOpening > 0 || spread.emergency > 0 || heldIn(savingsKey("emergency")) > 0)
    savings.push(savingsEnvelope(savingsKey("emergency"), "Emergency fund", spread.emergency, answers.savings.emergency, emergencyOpening, 6,
      "For real surprises: a lost job, a broken tooth, a dead battery. Aim for $1,000 first, then one month of bills."));
  if (goalName)
    savings.push(savingsEnvelope(savingsKey("goal"), goalName, spread.goal, answers.savings.goal, positive(goalAccount?.balance), 6, "What you told us you’re saving for."));
  for (const row of other) if (row !== goalAccount)
    savings.push(savingsEnvelope(`acct:${row.id}`, row.goal?.trim() || row.name.trim() || "Savings", 0, null, positive(row.balance), 6, "Money you had already set aside."));
  if (spread.cushion > 0)
    savings.push(savingsEnvelope(savingsKey("cushion"), "Things I forgot", spread.cushion, answers.savings.cushion, 0, 6,
      "Every first budget misses something. Use this instead of raiding another envelope."));

  const envelopes = uniqueNames([...bills, ...everyday, ...yearly, ...debt, ...savings]).map((row) => heldIn(row.key) > 0 ? { ...row, held: heldIn(row.key) } : row);
  const planned = sum(envelopes.map((row) => row.monthly));
  const paydays = answers.income
    .map((row) => ({ date: upcomingPayday(row.nextDate, row.frequency, today), amount: positive(row.amount) }))
    .filter((row): row is { date: string; amount: number } => !!row.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const nextPayday = paydays[0]?.date ?? null;
  return {
    income, planned, left: Math.round((income - planned) * 100) / 100, envelopes, nextPayday,
    nextPayAmount: sum(paydays.filter((row) => row.date === nextPayday).map((row) => row.amount)),
  };
}
function savingsEnvelope(key: string, name: string, monthly: number, chosen: string | null, opening: number, priority: number, notes: string): PlanEnvelope {
  return { key, group: "savings", name, monthly, origin: chosen === null ? "guess" : "you", priority, type: "monthly_expense", opening, notes,
    ...(opening > 0 ? { detail: `Starts with $${opening.toLocaleString("en-US")} you’ve saved` } : {}) };
}
/** Envelope names identify money, so two rows can never share one. */
function uniqueNames(rows: PlanEnvelope[]) {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const name = row.name.slice(0, 90), count = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), count);
    return { ...row, name: count > 1 ? `${name} (${count})` : name };
  });
}

/** Give money without a job somewhere useful: a small cushion first, then whatever they came here to do. */
function spreadLeftover(answers: SetupAnswers, free: number, income: number, hasDebt: boolean): Record<SavingsKey, number> {
  const chosen = answers.savings;
  const result: Record<SavingsKey, number> = { cushion: 0, emergency: 0, goal: 0, debt: 0 };
  let left = cents(free);
  for (const key of Object.keys(result) as SavingsKey[]) if (chosen[key] !== null) {
    result[key] = positive(chosen[key]);
    left -= cents(result[key]);
  }
  left = Math.max(0, left);
  const give = (key: SavingsKey, amount: number) => {
    if (chosen[key] !== null) return;
    const value = Math.min(left, Math.max(0, cents(amount)));
    result[key] = (cents(result[key]) + value) / 100;
    left -= value;
  };
  give("cushion", Math.min(100, Math.max(20, down(income * 0.05, 5))));
  const saved = sum(answers.accounts.filter((row) => row.type === "savings" && row.purpose === "emergency").map((row) => positive(row.balance)));
  const goal = answers.savingFor.trim() !== "";
  const debtFirst = hasDebt && chosen.debt === null && (answers.focus === "debt" || !goal);
  if (debtFirst) {
    // Some emergency money keeps the next surprise from going back on the card. Someone who runs
    // short before payday needs that breathing room more than a faster payoff.
    if (saved < 1000) give("emergency", down((left / 100) * (answers.focus === "debt" ? 0.35 : 0.65), 5));
    give("debt", left / 100);
  } else if (goal && chosen.goal === null) {
    if (saved < 1000) give("emergency", down((left / 100) * 0.35, 5));
    give("goal", left / 100);
  }
  give("emergency", left / 100);
  return result;
}

/** How far each guessed amount may be trimmed. Amounts someone typed are never touched. */
const floors: Record<string, number> = {
  fun: 0.3, "eating-out": 0.3, coffee: 0.3, vacation: 0.2, clothes: 0.5, personal: 0.5, birthdays: 0.5, holidays: 0.5, kids: 0.5,
  household: 0.6, medicine: 0.6, dental: 0.6, "car-repairs": 0.6, "home-repairs": 0.5, groceries: 0.75, gas: 0.8, transit: 0.8,
};
const tiers = [["fun", "eating-out", "coffee", "vacation"], ["clothes", "personal", "birthdays", "holidays", "kids", "household", "home-repairs"], ["medicine", "dental", "car-repairs", "groceries", "gas", "transit"]];
export interface Trim { list: "spending" | "yearly"; id: string; name: string; from: number; to: number; amount: string }

/**
 * Propose smaller starting guesses until the plan fits. Returns a proposal; nothing changes until it is accepted.
 * Floors are measured from the first guess, so asking twice never squeezes the same envelope further.
 */
export function proposeTrims(answers: SetupAnswers, plan: SetupPlan, today: string): { trims: Trim[]; short: number } {
  let need = -plan.left;
  const trims: Trim[] = [];
  for (const tier of tiers) {
    const rows = [
      ...answers.spending.filter((row) => row.origin === "guess" && tier.includes(row.key ?? "")).map((row) => ({ list: "spending" as const, row, from: positive(row.amount) })),
      ...answers.yearly.filter((row) => row.origin === "guess" && tier.includes(row.key ?? "")).map((row) => ({ list: "yearly" as const, row, from: yearlyPace(row, today).monthly })),
    ].filter((entry) => entry.from > 0);
    const room = rows.map((entry) => {
      const item = (entry.list === "spending" ? spendingCatalog : yearlyCatalog).find((row) => row.key === entry.row.key), now = positive(entry.row.amount);
      const first = item ? item.guess(answers.household, plan.income) : now;
      return Math.max(0, entry.from - entry.from * (first / now) * (floors[entry.row.key ?? ""] ?? 1));
    });
    const total = room.reduce((a, b) => a + b, 0);
    if (need <= 0 || total <= 0) continue;
    const ratio = Math.min(1, need / total);
    rows.forEach((entry, index) => {
      const target = Math.max(5, down(entry.from - room[index] * ratio, 5));
      if (target >= entry.from) return;
      if (entry.list === "spending") {
        trims.push({ list: "spending", id: entry.row.id, name: entry.row.name, from: entry.from, to: target, amount: String(target) });
        need -= entry.from - target;
      } else {
        const amount = String(Math.max(10, down(positive(entry.row.amount) * (target / entry.from), 10)));
        const to = yearlyPace({ ...entry.row, amount } as DraftYearly, today).monthly;
        if (to >= entry.from) return;
        trims.push({ list: "yearly", id: entry.row.id, name: entry.row.name, from: entry.from, to, amount });
        need -= entry.from - to;
      }
    });
  }
  return { trims, short: Math.max(0, Math.round(need * 100) / 100) };
}
export function applyTrims(answers: SetupAnswers, trims: Trim[]): SetupAnswers {
  const amount = (list: Trim["list"], id: string) => trims.find((trim) => trim.list === list && trim.id === id)?.amount;
  return {
    ...answers,
    spending: answers.spending.map((row) => ({ ...row, amount: amount("spending", row.id) ?? row.amount })),
    yearly: answers.yearly.map((row) => ({ ...row, amount: amount("yearly", row.id) ?? row.amount })),
  };
}

/** An amount as someone would type it: 45 or 128.40. */
export const amountText = (value: number) => Number.isInteger(value) ? String(value) : value.toFixed(2);

/** Whole dollars stay short; anything with cents shows both digits. */
export function dollars(value: number) {
  const digits = Number.isInteger(value) ? 0 : 2;
  return (value < 0 ? "−$" : "$") + Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: 2 });
}
