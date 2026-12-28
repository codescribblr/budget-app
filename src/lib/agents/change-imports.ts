import { z } from 'zod';
import { scheduleCategoryOverBudgetCheck } from '@/lib/budget/budget-alert-check';
import { resolveMerchantGroupIdsForImport } from '@/lib/db/merchant-groups';
import { findSavedDuplicates } from '@/lib/import/saved-duplicates';
import { fetchAllPages } from '@/lib/supabase/fetch-all-pages';
import { splits } from './change-transactions';
import { loadEnvelopes, loadPlaces, money, plural, refuse, rowsOf, saveChanges, splitsFor, type Step } from './changes';
import type { BudgetReader } from './reads';

const name = z.string().trim().min(1).max(200);
const WAITING = ['pending', 'reviewing', 'approved'];
const DUPLICATE = 'It looks like a transaction that is already saved.';

interface QueuedRow {
  id: number;
  revision: string;
  transaction_date: string;
  description: string;
  merchant: string;
  amount: number;
  transaction_type: 'income' | 'expense';
  hash: string;
  original_data: { _possibleDuplicate?: string } | null;
  suggested_category_id: number | null;
  category_suggestion: { categoryId?: number } | null;
  target_account_id: number | null;
  target_credit_card_id: number | null;
  is_historical: boolean;
  source_batch_id: string;
  tag_ids: number[] | null;
}

const queued = ({ db, budgetId }: BudgetReader) =>
  db
    .from('queued_imports')
    .select('id,revision,transaction_date,description,merchant,amount,transaction_type,hash,original_data,suggested_category_id,category_suggestion,target_account_id,target_credit_card_id,is_historical,source_batch_id,tag_ids')
    .eq('account_id', budgetId)
    .in('status', WAITING);

const duplicatesOf = ({ db, budgetId }: BudgetReader, rows: QueuedRow[]) =>
  findSavedDuplicates(db, budgetId, rows.map((row) => ({ ...row, date: row.transaction_date, amount: Number(row.amount), originalData: row.original_data })));

export const waitingImports = z.object({
  limit: z.number().int().min(1).max(100).optional().describe('Most transactions to list. 100 if left out.'),
  offset: z.number().int().min(0).optional().describe('Pass next_offset from the last result to see more.'),
});

export async function readWaitingImports(reader: BudgetReader, input: z.infer<typeof waitingImports>) {
  const offset = input.offset ?? 0;
  const [envelopes, places, all] = await Promise.all([
    loadEnvelopes(reader),
    loadPlaces(reader),
    fetchAllPages((from, to) => rowsOf<QueuedRow>(queued(reader).order('id', { ascending: true }).range(from, to))),
  ]);
  const next = offset + (input.limit ?? 100);
  const rows = all.slice(offset, next);
  const duplicates = await duplicatesOf(reader, rows);
  const accountOf = (row: QueuedRow) =>
    places.find((place) => (place.kind === 'account' ? place.id === row.target_account_id : place.id === row.target_credit_card_id))?.name ?? null;
  const perAccount = new Map<string | null, number>();
  for (const row of all) perAccount.set(accountOf(row), (perAccount.get(accountOf(row)) ?? 0) + 1);
  return {
    waiting: all.length,
    by_account: [...perAccount].map(([account, waiting]) => ({ account, waiting })),
    transactions: rows.map((row) => {
      const suggested = envelopes.find((envelope) => envelope.id === (row.suggested_category_id ?? row.category_suggestion?.categoryId));
      return {
        id: row.id,
        date: row.transaction_date,
        description: row.description,
        type: row.transaction_type,
        amount: money(row.amount),
        account: accountOf(row),
        ...(suggested ? { suggested_envelope: suggested.name } : {}),
        ...(row.is_historical ? { historical: true } : {}),
        ...(duplicates.has(row.hash) || row.original_data?._possibleDuplicate ? { likely_duplicate: true } : {}),
        ...(row.original_data?._possibleDuplicate ? { why_likely_duplicate: row.original_data._possibleDuplicate } : {}),
      };
    }),
    ...(next < all.length ? { next_offset: next } : {}),
  };
}

export const importReview = z.object({
  approve: z
    .array(
      z.object({
        id: z.number().int().positive().describe('The id from get_waiting_imports.'),
        envelope: name.optional().describe('The envelope for the whole amount. Use its exact name.'),
        splits: splits.optional().describe('Divide it between envelopes instead. The parts must add up to the full amount.'),
        allow_duplicate: z.boolean().optional().describe('Send true only when the person says a likely duplicate is a separate transaction.'),
      })
    )
    .max(100)
    .optional()
    .describe('Transactions to save to the budget, each with its envelope.'),
  leave_out: z.array(z.number().int().positive()).max(100).optional().describe('Ids to leave out of the budget, such as duplicates.'),
});

export async function reviewImports(reader: BudgetReader, input: z.infer<typeof importReview>) {
  const { db, budgetId } = reader;
  const approve = input.approve ?? [];
  const leaveOut = input.leave_out ?? [];
  const ids = [...approve.map((item) => item.id), ...leaveOut];
  if (!ids.length) refuse('Send at least one transaction to approve or leave out.');
  if (new Set(ids).size !== ids.length) refuse('The same transaction is listed twice. Send each one once.');

  const [envelopes, waiting] = await Promise.all([loadEnvelopes(reader), rowsOf<QueuedRow>(queued(reader).in('id', ids))]);
  const rows = new Map(waiting.map((row) => [row.id, row]));
  const missing = ids.filter((id) => !rows.has(id));
  if (missing.length) refuse(`These are not waiting for review: ${missing.join(', ')}. They may already be saved or left out.`);
  const chosen = approve.map((item) => {
    const row = rows.get(item.id)!;
    const parts = splitsFor(item, row.amount, envelopes, `transaction ${item.id}`);
    return { item, row, parts: parts ?? refuse(`Choose an envelope for transaction ${item.id}, "${row.description}".`) };
  });

  const notSaved: { id: number; description: string; reason: string }[] = [];
  const duplicates = await duplicatesOf(reader, chosen.map(({ row }) => row));
  const ready = chosen.filter(({ item, row }) => {
    if (!duplicates.has(row.hash) || item.allow_duplicate) return true;
    notSaved.push({ id: row.id, description: row.description, reason: `${DUPLICATE} Leave it out, or ask the person whether it is separate.` });
    return false;
  });

  let saved = 0;
  if (ready.length) {
    const merchants = await resolveMerchantGroupIdsForImport(ready.map(({ row }) => row.description));
    const batches = new Map<string, object[]>();
    ready.forEach(({ row, parts }, index) => {
      const item = {
        id: `queued-${row.id}`,
        queuedId: row.id,
        expectedRevision: row.revision,
        requireCategoryReview: false,
        forceImport: duplicates.has(row.hash),
        patch: {
          merchant_group_id: merchants[index],
          date: row.transaction_date,
          description: row.description,
          transaction_type: row.transaction_type,
          total_amount: money(row.amount),
          is_historical: row.is_historical,
          account_id: row.target_account_id,
          credit_card_id: row.target_credit_card_id,
          splits: parts,
          tag_ids: row.tag_ids ?? [],
        },
      };
      batches.set(row.source_batch_id, [...(batches.get(row.source_batch_id) ?? []), item]);
    });
    const steps = [...batches].map(([batchId, items]): Step => ({ do: 'import', batchId, items }));
    for (const result of await saveChanges(reader, steps, {})) {
      saved += result.imported;
      for (const row of result.skippedItems) notSaved.push({ id: Number(String(row.id).slice(7)), description: row.description, reason: row.reason });
      for (const row of result.failures) notSaved.push({ id: Number(String(row.id).slice(7)), description: row.description, reason: row.error });
    }
    const touched = new Set(ready.filter(({ row }) => !row.is_historical).flatMap(({ parts }) => parts.map((part) => part.category_id)));
    if (saved && touched.size) scheduleCategoryOverBudgetCheck(budgetId, [...touched]);
  }

  let leftOut = 0;
  if (leaveOut.length) {
    const now = new Date().toISOString();
    leftOut = (
      await rowsOf(
        db
          .from('queued_imports')
          .update({ status: 'rejected', reviewed_at: now, updated_at: now })
          .eq('account_id', budgetId)
          .in('id', leaveOut)
          .in('status', WAITING)
          .select('id')
      )
    ).length;
  }
  return {
    summary: [
      `Saved ${plural(saved, 'transaction')}`,
      leftOut ? `left out ${leftOut}` : '',
      notSaved.length ? `${notSaved.length} not saved` : '',
    ].filter(Boolean).join(', ') + '.',
    saved,
    left_out: leftOut,
    ...(notSaved.length ? { not_saved: notSaved } : {}),
  };
}
