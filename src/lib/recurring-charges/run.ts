import { aiLimits, askAdvisor, planQuestions, type Advisor, type MerchantAnswer } from "./ai";
import { changeAlert, upcomingAlert, wants, wantsUpcoming } from "./alerts";
import { findRecurringCharges } from "./find";
import type { System } from "./old-system";
import type { Alert, AlertSettings, Choice, DateOnly, OwnSettings, Purchase, RecurringCharge } from "./types";

/**
 * STUB: no scheduled job runs this and no store reads the database yet.
 * Every store method must filter by `budgetId`, because the job's database
 * client can see every budget.
 */
export interface RecurringStore {
  /** Null when this budget isn't using the new system. */
  open(budgetId: number): Promise<{ firstLook: boolean; questionsLeft: number; everyoneLeft: number } | null>;
  purchases(budgetId: number): Promise<Purchase[]>;
  choices(budgetId: number): Promise<Map<string, Choice>>;
  answers(budgetId: number): Promise<Map<string, MerchantAnswer>>;
  saveAnswers(budgetId: number, answers: MerchantAnswer[], asked: number): Promise<void>;
  saveCharges(budgetId: number, charges: RecurringCharge[]): Promise<void>;
  people(budgetId: number): Promise<Person[]>;
  /** False when this person already got this alert. The database decides, so two runs can't both win. */
  claim(budgetId: number, personId: string, alert: Alert): Promise<boolean>;
  send(budgetId: number, person: Person, alerts: Alert[]): Promise<void>;
}
export interface Person {
  id: string;
  /** From systemThatAlerts, across every budget this person belongs to. */
  alertedBy: System;
  settings: AlertSettings;
  own: Map<string, OwnSettings>;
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
    const claimed: Alert[] = [];
    for (const alert of alertsFor(charges, person, today))
      if (await store.claim(budgetId, person.id, alert)) claimed.push(alert);
    // Everything found today goes out as one message.
    if (claimed.length) await store.send(budgetId, person, claimed);
  }
}

export function alertsFor(
  charges: RecurringCharge[],
  { settings, own }: Pick<Person, "settings" | "own">,
  today: DateOnly,
): Alert[] {
  return charges.flatMap((charge) => {
    const mine = own.get(charge.key);
    const change = changeAlert(charge, today);
    const upcoming = wantsUpcoming(charge, settings, mine) ? upcomingAlert(charge, today, settings.daysBefore) : null;
    return [change && wants(change.type, settings, mine) ? change : null, upcoming].filter((alert) => alert !== null);
  });
}
