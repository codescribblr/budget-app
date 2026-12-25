import { z } from "zod";
import { cents } from "@/lib/new-look";
import { annualIncome, buildPlan, includesExtraPaychecks, parseAmount } from "./plan";
import { buildFunding } from "./funding";
import { isDate } from "./schedule";
import type { MoveResult, SetupAnswers, SetupPlan } from "./types";

const text = (max: number) => z.string().max(max);
const row = { id: text(60).min(1), origin: z.enum(["you", "story", "statement", "app", "guess"]).optional(), check: z.boolean().optional() };
/** The saved draft. Bounded so an abandoned draft can never become a large record. */
export const answersSchema = z.object({
  version: z.literal(1),
  path: z.enum(["questions", "quick", "move"]).nullable(),
  experience: z.enum(["new", "tracker", "envelopes"]).nullable(),
  focus: z.enum(["stretch", "debt", "save", "see", "together"]).nullable(),
  story: text(4000), storyRead: z.boolean(), statementRead: z.boolean(),
  household: z.object({
    adults: z.union([z.literal(1), z.literal(2)]).nullable(), kids: z.number().int().min(0).max(15),
    home: z.enum(["rent", "own", "free"]).nullable(), car: z.boolean().nullable(), pets: z.boolean().nullable(),
    eatingOut: z.enum(["rarely", "weekly", "often", "daily"]).nullable(), habits: z.array(text(40)).max(40), habitsAsked: z.boolean(),
  }),
  accounts: z.array(z.object({ ...row, name: text(100), type: z.enum(["checking", "savings", "cash"]), balance: text(20),
    purpose: z.enum(["everyday", "emergency", "other"]), goal: text(100).optional() })).max(30),
  noCards: z.boolean(),
  cards: z.array(z.object({ ...row, name: text(100), owed: text(20), limit: text(20), payoff: z.enum(["full", "carry"]).nullable(), payment: text(20), dueDay: text(2) })).max(30),
  income: z.array(z.object({ ...row, name: text(100), amount: text(20),
    frequency: z.enum(["weekly", "bi-weekly", "semi-monthly", "monthly", "quarterly", "annually"]), nextDate: text(10), varies: z.boolean() })).max(20),
  bills: z.array(z.object({ ...row, key: text(40).optional(), name: text(100), amount: text(20), dueDay: text(2) })).max(60),
  spending: z.array(z.object({ ...row, key: text(40).optional(), name: text(100), amount: text(20) })).max(60),
  yearly: z.array(z.object({ ...row, key: text(40).optional(), name: text(100), amount: text(20), every: z.enum(["year", "half", "quarter"]), nextMonth: text(7) })).max(40),
  gapsDismissed: z.array(text(40)).max(40),
  savingFor: text(100),
  savings: z.object({ cushion: text(20).nullable(), emergency: text(20).nullable(), goal: text(20).nullable(), debt: text(20).nullable() }),
  funding: z.record(text(80), text(20)).refine((value) => Object.keys(value).length <= 200),
  seeded: z.array(text(20)).max(10),
  held: z.record(text(80), text(20)).refine((value) => Object.keys(value).length <= 200).optional(),
  move: z.object({
    app: text(20), files: z.array(text(200)).max(40), from: text(10).nullable(), to: text(10).nullable(), count: z.number().int().min(0).max(200_000), history: z.boolean(), before: z.number().int().min(0).max(2000),
    links: z.array(z.object({ old: text(220), key: text(80) })).max(600), accounts: z.array(z.object({ old: text(200), row: text(60) })).max(100),
  }).nullable().optional(),
}) satisfies z.ZodType<SetupAnswers>;

/** What still has to be true before money records can be created. */
export function setupProblem(answers: SetupAnswers, today: string, options: { yearlyEnvelopes: boolean }): string | null {
  if (!isDate(today)) return "Your device’s date could not be read. Check it and try again.";
  if (!answers.accounts.some((row) => row.name.trim() && parseAmount(row.balance) !== null)) return "Add at least one account and what’s in it today.";
  if (answers.accounts.some((row) => !row.name.trim() || parseAmount(row.balance) === null)) return "Check your accounts. Each one needs a name and a balance.";
  if (!answers.noCards && answers.cards.some((card) => !card.name.trim() || parseAmount(card.owed) === null || card.payoff === null))
    return "Check your credit cards. Each one needs a name, what you owe, and how you pay it.";
  if (!answers.income.some((income) => (parseAmount(income.amount) ?? 0) > 0)) return "Add what you usually bring home.";
  const plan = buildPlan(answers, today, options);
  if (!plan.envelopes.length) return "Add at least one bill or spending envelope.";
  if (plan.envelopes.length > 140) return "That’s more envelopes than setup can create at once. Combine a few and try again.";
  const funding = buildFunding(answers, plan, today);
  if (cents(funding.total) > Math.max(0, cents(funding.available))) return "You’ve put more into envelopes than you have. Lower a few amounts.";
  return null;
}

/** The exact records setup creates. Built on the server from the saved answers, never sent by the browser. */
export function buildRecords(answers: SetupAnswers, today: string, options: { yearlyEnvelopes: boolean }) {
  const plan = buildPlan(answers, today, options), funding = buildFunding(answers, plan, today);
  const carried = new Set(answers.cards.filter((card) => card.payoff === "carry").map((card) => card.id));
  return {
    plan, funding,
    records: {
      today,
      accounts: answers.accounts.map((account) => ({ name: account.name.trim(), type: account.type, balance: parseAmount(account.balance) ?? 0 })),
      cards: (answers.noCards ? [] : answers.cards).map((card) => {
        const owed = Math.max(0, parseAmount(card.owed) ?? 0);
        return { name: card.name.trim(), owed, limit: Math.max(owed, parseAmount(card.limit) ?? 0), carried: carried.has(card.id) && owed > 0 };
      }),
      income: answers.income.filter((income) => (parseAmount(income.amount) ?? 0) > 0).map((income) => ({
        name: income.name.trim() || "Paycheck", annual: annualIncome(income), frequency: income.frequency, includeExtra: includesExtraPaychecks(income),
      })),
      envelopes: plan.envelopes.map((envelope) => ({
        name: envelope.name, monthly: envelope.monthly, priority: envelope.priority, type: envelope.type, opening: envelope.opening,
        fund: funding.amounts[envelope.key] ?? 0, notes: envelope.notes, ...(envelope.annual ? { annual: envelope.annual } : {}),
      })),
      systemCategories: [
        { name: "Paycheck", notes: "Use this for money coming in. It never changes an envelope." },
        { name: "Transfers & card payments", notes: "Use this for moving money between your own accounts or paying a card you pay in full. It never changes an envelope." },
      ],
      summary: { nextPayday: plan.nextPayday, nextPayAmount: plan.nextPayAmount, focus: answers.focus, experience: answers.experience, path: answers.path, ...(answers.move?.history ? { move: moveResult(answers, plan) } : {}) },
    },
  };
}

/** Envelopes and accounts are found by the names they were created with. */
export function moveResult(answers: SetupAnswers, plan: SetupPlan): MoveResult | null {
  if (!answers.move) return null;
  const names = new Map(plan.envelopes.map((row) => [row.key, row.name]));
  return {
    app: answers.move.app, count: answers.move.count,
    links: answers.move.links.flatMap(({ old, key }) => names.has(key) ? [{ old, envelope: names.get(key)! }] : []),
    accounts: answers.move.accounts.flatMap(({ old, row }): MoveResult["accounts"] => {
      const account = answers.accounts.find((item) => item.id === row), card = answers.noCards ? undefined : answers.cards.find((item) => item.id === row);
      return account ? [{ old, name: account.name.trim(), card: false }] : card ? [{ old, name: card.name.trim(), card: true }] : [];
    }),
  };
}
