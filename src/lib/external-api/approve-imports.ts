import { NextResponse } from 'next/server';
import {
  approveAndImportQueuedTransactions,
  convertQueuedImportToParsedTransaction,
  NothingImportedError,
} from '@/lib/automatic-imports/queue-manager';
import { externalApiData } from './handler';
import { ExternalApiValidationError, getExternalDb, requireOwnImportRows } from './query-helpers';
import type { ExternalApiContext } from './types';

/**
 * Fills in the rows a caller sent from the queued imports they name, so a caller
 * only has to send what it changes. Checks them all before anything is saved: a
 * bad split would otherwise fail after its transaction exists.
 */
async function completeRows(budgetId: number, ids: number[], rows: any[]) {
  const splitsAreValid = rows.every(
    (row) =>
      Array.isArray(row?.splits) &&
      row.splits.length > 0 &&
      row.splits.every((split: any) => Number.isSafeInteger(split?.categoryId) && Number.isFinite(split.amount))
  );
  if (!splitsAreValid) {
    throw new ExternalApiValidationError('Each transaction needs splits with a numeric categoryId and amount');
  }
  await requireOwnImportRows(budgetId, rows);

  const { data, error } = await getExternalDb()
    .from('queued_imports')
    .select('*')
    .eq('account_id', budgetId)
    .in('id', ids);
  if (error) throw error;

  const queued = new Map(data.map((row) => [`queued-${row.id}`, row]));
  if (new Set(rows.map((row) => row.id).filter((id) => queued.has(id))).size !== rows.length) {
    throw new ExternalApiValidationError('Each transaction needs the id of a different import in ids, such as queued-12');
  }
  return Promise.all(
    rows.map(async (row) => ({
      ...(await convertQueuedImportToParsedTransaction(queued.get(row.id))),
      ...row,
      // The queue's own hash is what stops one import from being saved twice.
      hash: queued.get(row.id).hash,
    }))
  );
}

/** Imports queued transactions, with the caller's own category splits if it sends any. */
export async function approveImports(
  context: ExternalApiContext,
  body: { ids?: unknown; transactionsWithSplits?: unknown }
) {
  const ids = (Array.isArray(body.ids) ? body.ids : [])
    .map((value) => parseInt(String(value), 10))
    .filter((id) => !Number.isNaN(id));
  if (ids.length === 0) throw new ExternalApiValidationError('ids array is required');

  const sent = Array.isArray(body.transactionsWithSplits) ? body.transactionsWithSplits : [];
  const rows = sent.length > 0 ? await completeRows(context.budgetAccountId, ids, sent) : [];
  try {
    const result = await approveAndImportQueuedTransactions(ids, rows);
    return NextResponse.json(externalApiData(result, context));
  } catch (error) {
    if (error instanceof NothingImportedError) throw new ExternalApiValidationError(error.message);
    throw error;
  }
}
