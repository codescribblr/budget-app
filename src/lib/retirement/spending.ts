import { cents } from "../new-look";

export interface SpendingRow {
  date: string;
  total_amount: number | string;
  transaction_type: string | null;
  splits: { category_id: number; amount: number | string }[];
}
export interface SpendingEnvelope { id: number; is_system: boolean | null; is_buffer: boolean | null; is_goal: boolean | null }
export interface ActualSpending { monthly: number; months: number }

/** How far back to look, and the fewest full months worth showing. A year has every yearly bill in it once. */
export const LOOK_BACK = 12, ENOUGH = 3;

/** The full months before this day, from the first of the earliest to the first of this one. */
export function monthsBefore(today: string) {
  const [year, month] = today.split("-").map(Number);
  const first = (back: number) => new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 10);
  return { start: first(LOOK_BACK), end: first(0) };
}

/**
 * What a typical month really costs: purchases less refunds, without transfers, card payments or money spent from goals.
 * Months before the first purchase don't count, since a new budget has nothing in them.
 */
export function actualSpending(rows: SpendingRow[], envelopes: SpendingEnvelope[]): ActualSpending | null {
  const left = new Set(envelopes.filter(({ is_system, is_buffer, is_goal }) => is_system || is_buffer || is_goal).map(({ id }) => id));
  const months = new Map<string, number>();
  for (const { date, total_amount, transaction_type, splits } of rows) {
    const income = transaction_type === "income";
    const assigned = splits.reduce((sum, { amount }) => sum + cents(Number(amount)), 0);
    const counted = splits.reduce((sum, { category_id, amount }) => sum + (left.has(category_id) ? 0 : cents(Number(amount))), 0);
    // Money in without an envelope is pay, not a refund.
    const change = income ? -counted : counted + Math.max(0, cents(Number(total_amount)) - assigned);
    if (change) months.set(date.slice(0, 7), (months.get(date.slice(0, 7)) ?? 0) + change);
  }
  const first = [...months.keys()].sort()[0], last = rows.map(({ date }) => date).sort().at(-1);
  if (!first || !last) return null;
  const count = (Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(last.slice(5, 7)) - Number(first.slice(5, 7)) + 1;
  const total = [...months.values()].reduce((sum, amount) => sum + amount, 0);
  return count >= ENOUGH && total > 0 ? { monthly: Math.round(total / count) / 100, months: count } : null;
}
