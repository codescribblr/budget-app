import { aiLimits, askAdvisor, planQuestions, type Advisor, type MerchantAnswer } from "./ai";
import { findRecurringCharges } from "./find";
import { messageFor, toNotification, type Listener } from "./message";
import type { System } from "./old-system";
import type { Choice, DateOnly, Message, Purchase, RecurringCharge } from "./types";

/**
 * STUB: no scheduled job runs this and no store reads the database yet.
 * Every store method must filter by `budgetId`, because the job's database
 * client can see every budget.
 */
export interface RecurringStore {
  /** For links in emails, with no slash at the end. */
  siteUrl: string;
  /** Null when this budget isn't using the new system. */
  open(budgetId: number): Promise<{ firstLook: boolean; questionsLeft: number; everyoneLeft: number } | null>;
  purchases(budgetId: number): Promise<Purchase[]>;
  choices(budgetId: number): Promise<Map<string, Choice>>;
  answers(budgetId: number): Promise<Map<string, MerchantAnswer>>;
  saveAnswers(budgetId: number, answers: MerchantAnswer[], asked: number): Promise<void>;
  saveCharges(budgetId: number, charges: RecurringCharge[]): Promise<void>;
  people(budgetId: number): Promise<Person[]>;
  /**
   * Saves the message with only what this person hasn't been told. Null when that
   * leaves nothing, or when they already got a message today or a roundup this
   * week. The database decides (`claim_recurring_message`), so two runs can't both win.
   */
  claim(budgetId: number, personId: string, message: Message): Promise<(Message & { id: number }) | null>;
  send(budgetId: number, person: Person, notification: ReturnType<typeof toNotification>): Promise<void>;
}
export interface Person extends Listener {
  id: string;
  /** From systemThatAlerts, across every budget this person belongs to. */
  alertedBy: System;
}

/** One budget, once a day and after an import. The rules cost nothing, so it can run often. */
export async function checkBudget(store: RecurringStore, advisor: Advisor, budgetId: number, today: DateOnly) {
  const budget = await store.open(budgetId);
  if (!budget) return;
  const [purchases, choices, answers] = await Promise.all([
    store.purchases(budgetId),
    store.choices(budgetId),
    store.answers(budgetId),
  ]);
  const find = () => findRecurringCharges({ purchases, choices, answers, today });
  let charges = find();

  const questions = planQuestions(
    charges.filter((charge) => charge.status === "unsure"),
    new Set(answers.keys()),
    { budget: Math.min(budget.questionsLeft, aiLimits.firstLook), everyone: budget.everyoneLeft },
  );
  if (questions.length) {
    const learned = await askAdvisor(advisor, questions);
    // Count every question, answered or not, so a silent AI can't be asked forever.
    await store.saveAnswers(budgetId, learned, questions.length);
    for (const answer of learned) answers.set(answer.key, answer);
    charges = find();
  }
  await store.saveCharges(budgetId, charges);

  // The first look only learns. Nobody wants twenty alerts about things already paid.
  if (budget.firstLook) return;
  for (const person of await store.people(budgetId)) {
    if (person.alertedBy !== "new") continue;
    const message = messageFor(charges, person, today);
    const claimed = message && (await store.claim(budgetId, person.id, message));
    if (claimed) await store.send(budgetId, person, toNotification(claimed, charges, claimed.id, store.siteUrl));
  }
}
