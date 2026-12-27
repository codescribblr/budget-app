import { personalPayment } from "./merchants";
import type { Kind, RecurringCharge, Rhythm } from "./types";

/**
 * STUB: nothing in the app calls an AI for this yet, and `noAdvisor` never will.
 * The real advisor asks one question per merchant, many merchants at a time.
 */
export interface MerchantQuestion {
  key: string;
  /** The merchant's name only. Never a date, an account or the bank's raw text. */
  merchant: string;
  rhythm: Rhythm;
  typicalDollars: number;
  timesSeen: number;
}
export interface MerchantAnswer {
  key: string;
  recurring: "yes" | "no" | "unsure";
  kind?: Kind;
}
export interface Advisor {
  ask(questions: MerchantQuestion[]): Promise<MerchantAnswer[]>;
}
export const noAdvisor: Advisor = { ask: async () => [] };

/** PLUG IN HERE: the hard limits. Past one, a charge stays "not sure" and costs nothing. */
export const aiLimits = {
  merchantsPerRequest: 25,
  /** The first time a budget is looked at, and each month after that. */
  firstLook: 50,
  perMonth: 20,
  /** Every budget together, per day. */
  everyonePerDay: 2_000,
};

/** The biggest yearly costs first, within the limits. A saved answer is never asked again. */
export function planQuestions(
  unsure: RecurringCharge[],
  answered: ReadonlySet<string>,
  left: { budget: number; everyone: number },
): MerchantQuestion[] {
  return unsure
    .filter((charge) => !answered.has(charge.key))
    .filter((charge) => !charge.purchases.some((p) => personalPayment.test(`${p.merchant} ${p.description}`)))
    .sort((a, b) => b.expectedCents * b.purchases.length - a.expectedCents * a.purchases.length)
    .slice(0, Math.max(0, Math.min(left.budget, left.everyone)))
    .map((charge) => ({
      key: charge.key,
      merchant: charge.purchases[0].merchant,
      rhythm: charge.rhythm,
      typicalDollars: Math.round(charge.expectedCents / 100),
      timesSeen: charge.purchases.length,
    }));
}

export async function askAdvisor(advisor: Advisor, questions: MerchantQuestion[]) {
  const answers: MerchantAnswer[] = [];
  for (let i = 0; i < questions.length; i += aiLimits.merchantsPerRequest)
    answers.push(...(await advisor.ask(questions.slice(i, i + aiLimits.merchantsPerRequest))));
  // Only keep answers to questions that were asked.
  const asked = new Set(questions.map((question) => question.key));
  return answers.filter((answer) => asked.has(answer.key));
}
