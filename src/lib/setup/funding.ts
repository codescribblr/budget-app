import { cents } from "@/lib/new-look";
import { parseAmount } from "./plan";
import { addDays, daysBetween, monthsBetween } from "./schedule";
import type { FirstFunding, PlanEnvelope, SetupAnswers, SetupPlan } from "./types";

const DAYS_IN_MONTH = 365 / 12;

/** Spendable money today: everyday accounts, minus cards paid in full because that money is already spent. */
export function moneyOnHand(answers: SetupAnswers) {
  const owned = answers.accounts.filter((row) => row.purpose === "everyday" || row.type !== "savings")
    .reduce((total, row) => total + cents(parseAmount(row.balance) ?? 0), 0);
  // An overdrawn savings account still reduces what can be spent.
  const overdrawn = answers.accounts.filter((row) => row.type === "savings" && row.purpose !== "everyday")
    .reduce((total, row) => total + Math.min(0, cents(parseAmount(row.balance) ?? 0)), 0);
  const cards = answers.noCards ? 0 : answers.cards.filter((card) => card.payoff !== "carry")
    .reduce((total, card) => total + Math.max(0, cents(parseAmount(card.owed) ?? 0)), 0);
  return (owned + overdrawn - cards) / 100;
}

/**
 * Put today's money to work in the order it will be needed: food and getting around until the next
 * payday, then bills due before it, then other day-to-day costs, then whatever comes due next,
 * and bills without a due date after those.
 * Whatever is left stays in Available to save. Rent can sometimes wait a few days; dinner cannot.
 */
export function buildFunding(answers: SetupAnswers, plan: SetupPlan, today: string, options: { fill?: boolean } = {}): FirstFunding {
  const available = moneyOnHand(answers);
  const horizon = plan.nextPayday ?? addDays(today, 30);
  const amounts: Record<string, number> = Object.fromEntries(plan.envelopes.map((row) => [row.key, 0]));
  let left = Math.max(0, cents(available));
  const chosen = new Set<string>();
  for (const row of plan.envelopes) {
    const typed = answers.funding[row.key];
    if (typed === undefined) continue;
    chosen.add(row.key);
    amounts[row.key] = Math.max(0, parseAmount(typed) ?? 0);
    left -= cents(amounts[row.key]);
  }
  const give = (row: PlanEnvelope, target: number) => {
    if (chosen.has(row.key)) return;
    const more = Math.max(0, Math.min(left, cents(target) - cents(amounts[row.key])));
    amounts[row.key] = (cents(amounts[row.key]) + more) / 100;
    left -= more;
  };
  // Someone moving in already gave this money jobs. Put it back where it was, most needed first if some has
  // been spent since, and leave the rest unassigned like it was unless they ask us to fill what's short.
  if (Object.keys(answers.held ?? {}).length) {
    for (const row of [...plan.envelopes].sort((a, b) => a.priority - b.priority)) if (row.held) give(row, row.held);
    if (left > 0 && !options.fill) return finish([]);
  }
  const dated = (row: PlanEnvelope) => row.group === "bills" || row.group === "debt";
  const urgent = plan.envelopes.filter((row) => dated(row) && row.dueDate && row.dueDate <= horizon)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || a.priority - b.priority);
  const undated = plan.envelopes.filter((row) => dated(row) && !row.dueDate);
  const later = plan.envelopes.filter((row) => dated(row) && row.dueDate && row.dueDate > horizon)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const everyday = plan.envelopes.filter((row) => row.group === "everyday").sort((a, b) => a.priority - b.priority);
  const yearly = plan.envelopes.filter((row) => row.group === "yearly")
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  const part = Math.min(1, daysBetween(today, horizon) / DAYS_IN_MONTH);

  for (const row of everyday.filter((entry) => entry.priority <= 3)) give(row, Math.ceil(row.monthly * part));
  for (const row of urgent) give(row, row.minimum ?? row.monthly);
  for (const row of everyday.filter((entry) => entry.priority <= 4)) give(row, Math.ceil(row.monthly * part));
  // A card payment with no known date could be due any day, and missing it costs a fee.
  for (const row of undated.filter((entry) => entry.group === "debt")) give(row, row.minimum ?? row.monthly);
  // One paycheck rarely covers a big bill due right after it, so start on that before bills with no date.
  for (const row of later.filter((entry) => entry.dueDate! <= addDays(horizon, 14))) give(row, row.minimum ?? row.monthly);
  for (const row of undated) give(row, row.minimum ?? row.monthly);
  for (const row of everyday.filter((entry) => entry.priority > 4)) give(row, Math.ceil(row.monthly * part));
  // A yearly cost due within two months cannot wait for a comfortable month.
  for (const row of yearly) if (row.dueDate && monthsBetween(today.slice(0, 7), row.dueDate.slice(0, 7)) <= 2) give(row, row.monthly);
  for (const row of later) give(row, row.minimum ?? row.monthly);
  for (const row of everyday) give(row, row.monthly);
  for (const row of yearly) give(row, row.monthly);
  // Extra debt payments wait until the month's real costs are covered.
  for (const row of plan.envelopes.filter((entry) => entry.group === "debt")) give(row, row.monthly);
  for (const row of plan.envelopes.filter((entry) => entry.group === "savings")) give(row, row.monthly);

  return finish(urgent);

  function finish(due: PlanEnvelope[]): FirstFunding {
    const total = Object.values(amounts).reduce((sum, value) => sum + cents(value), 0) / 100;
    return {
      available, amounts, total, left: (cents(available) - cents(total)) / 100,
      uncovered: due.filter((row) => cents(amounts[row.key]) < cents(row.minimum ?? row.monthly))
        .map((row) => ({ key: row.key, name: row.name, short: (cents(row.minimum ?? row.monthly) - cents(amounts[row.key])) / 100, dueDate: row.dueDate! })),
    };
  }
}
