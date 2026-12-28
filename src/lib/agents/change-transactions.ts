import { z } from 'zod';
import { scheduleCategoryOverBudgetCheck } from '@/lib/budget/budget-alert-check';
import { splitRowsDiffer } from '@/lib/category-transaction-edits';
import { chunkValues } from '@/lib/supabase/fetch-all-pages';
import { loadEnvelopes, loadPlaces, money, pick, placeColumns, plural, refuse, rowsOf, saveChanges, splitsFor, versions, type Step } from './changes';
import type { BudgetReader } from './reads';
import { NO_ENVELOPE } from './spending';

export const amount = z.number().positive().max(99_999_999.99).multipleOf(0.01);
export const day = z.iso.date();
const name = z.string().trim().min(1).max(200);
export const splits = z.array(z.object({ envelope: name, amount })).min(1).max(50);

export const transactionChanges = z.object({
  transactions: z
    .array(
      z.object({
        id: z.number().int().positive().describe('The transaction id from search_transactions.'),
        envelope: name.optional().describe('Put the whole transaction in this envelope. Use its exact name.'),
        splits: splits.optional().describe('Divide it between envelopes instead. Send every part. They must add up to the full amount.'),
        date: day.optional(),
        description: z.string().trim().min(1).max(500).optional(),
        type: z.enum(['expense', 'income']).optional().describe('Money out or money in.'),
        account: name.optional().describe('The bank account or credit card it belongs to. Use its exact name.'),
      })
    )
    .min(1)
    .max(100)
    .describe('Only what you send for each one changes.'),
});

interface Row {
  id: number;
  revision: string;
  date: string;
  description: string;
  total_amount: number;
  transaction_type: 'income' | 'expense';
  account_id: number | null;
  credit_card_id: number | null;
  is_historical: boolean;
  splits: { category_id: number; amount: number }[];
}

export async function changeTransactions(reader: BudgetReader, input: z.infer<typeof transactionChanges>) {
  const ids = input.transactions.map((item) => item.id);
  if (new Set(ids).size !== ids.length) refuse('The same transaction is listed twice. Send each one once.');
  const [envelopes, places, pages] = await Promise.all([
    loadEnvelopes(reader),
    loadPlaces(reader),
    Promise.all(
      chunkValues(ids, 100).map((some) =>
        rowsOf<Row>(
          reader.db
            .from('transactions')
            .select('id,revision,date,description,total_amount,transaction_type,account_id,credit_card_id,is_historical,splits:transaction_splits(category_id,amount)')
            .eq('budget_account_id', reader.budgetId)
            .in('id', some)
        )
      )
    ),
  ]);
  const rows = new Map(pages.flat().map((row) => [row.id, row]));
  const missing = ids.filter((id) => !rows.has(id));
  if (missing.length) refuse(`This budget has no transaction with the id ${missing.join(', ')}.`);

  const envelopeNames = new Map(envelopes.map((item) => [item.id, item.name]));
  const show = (row: Pick<Row, 'date' | 'description' | 'transaction_type' | 'account_id' | 'credit_card_id' | 'splits'>) => ({
    date: row.date,
    description: row.description,
    type: row.transaction_type,
    account: places.find((place) => (place.kind === 'account' ? place.id === row.account_id : place.id === row.credit_card_id))?.name ?? null,
    envelopes: row.splits.length
      ? row.splits.map((split) => ({ name: envelopeNames.get(split.category_id) ?? NO_ENVELOPE, amount: money(split.amount) }))
      : [{ name: NO_ENVELOPE }],
  });

  const steps: Step[] = [];
  const changed: object[] = [];
  const alreadyRight: number[] = [];
  const touched = new Set<number>();
  for (const { id, envelope, splits: parts, account, type, ...plain } of input.transactions) {
    const row = rows.get(id)!;
    const label = `transaction ${id}`;
    if (envelope && row.splits.length > 1) {
      refuse(`Transaction ${id} is split between ${row.splits.map((split) => envelopeNames.get(split.category_id)).join(' and ')}. Send splits with every part, so none is lost.`);
    }
    const next = splitsFor({ envelope, splits: parts }, row.total_amount, envelopes, label);
    const wanted = {
      ...plain,
      ...(type ? { transaction_type: type } : {}),
      ...(account ? placeColumns(pick(places, account, 'account')) : {}),
    };
    const patch: Record<string, unknown> = Object.fromEntries(Object.entries(wanted).filter(([key, value]) => row[key as keyof Row] !== value));
    if (next && splitRowsDiffer(row.splits, next)) patch.splits = next;
    if (!Object.keys(patch).length) {
      alreadyRight.push(id);
      continue;
    }
    steps.push({ do: 'transaction', id, patch });
    changed.push({ id, amount: money(row.total_amount), before: show(row), after: show({ ...row, ...patch }) });
    if (!row.is_historical) for (const split of next ?? row.splits) touched.add(split.category_id);
  }
  if (steps.length) {
    await saveChanges(reader, steps, versions('transactions', steps.map((step) => rows.get((step as { id: number }).id)!)));
    if (touched.size) scheduleCategoryOverBudgetCheck(reader.budgetId, [...touched]);
  }
  return {
    summary: steps.length ? `Changed ${plural(steps.length, 'transaction')}.` : 'Everything was already that way.',
    changed,
    ...(alreadyRight.length ? { already_that_way: alreadyRight } : {}),
  };
}
