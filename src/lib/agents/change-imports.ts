import { createHash } from 'node:crypto';
import { z } from 'zod';
import { getOrCreateManualImportSetup, queueTransactions } from '@/lib/automatic-imports/queue-manager';
import { scheduleCategoryOverBudgetCheck } from '@/lib/budget/budget-alert-check';
import { resolveMerchantGroupIdsForImport } from '@/lib/db/merchant-groups';
import { buildAccount } from '@/lib/import/files/accounts';
import { FileReadError } from '@/lib/import/files/errors';
import { findSavedDuplicates } from '@/lib/import/saved-duplicates';
import { openStatement, readStatement, signExample, type StatementSource } from '@/lib/import/statement';
import { initializeProcessingTasks } from '@/lib/processing-tasks';
import { fetchAllPages } from '@/lib/supabase/fetch-all-pages';
import { amount, day, splits } from './change-transactions';
import { list, loadEnvelopes, loadPlaces, money, pick, placeColumns, plural, refuse, rowsOf, saveChanges, splitsFor, type Step } from './changes';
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
  original_data: unknown;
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
  return {
    waiting: all.length,
    transactions: rows.map((row) => {
      const suggested = envelopes.find((envelope) => envelope.id === (row.suggested_category_id ?? row.category_suggestion?.categoryId));
      return {
        id: row.id,
        date: row.transaction_date,
        description: row.description,
        type: row.transaction_type,
        amount: money(row.amount),
        account: places.find((place) => (place.kind === 'account' ? place.id === row.target_account_id : place.id === row.target_credit_card_id))?.name ?? null,
        ...(suggested ? { suggested_envelope: suggested.name } : {}),
        ...(row.is_historical ? { historical: true } : {}),
        ...(duplicates.has(row.hash) ? { likely_duplicate: true } : {}),
      };
    }),
    ...(next < all.length ? { next_offset: next } : {}),
  };
}

export const importedStatement = z.object({
  account: name.describe('The bank account or credit card these transactions belong to. Use its exact name from get_accounts.'),
  file_name: name.optional().describe('What to call this upload, such as the name of the file.'),
  file_text: z
    .string()
    .max(900_000)
    .optional()
    .describe('The whole text of a file downloaded from a bank: CSV, OFX, QFX, QBO, QIF or IIF. Copy it exactly. For a PDF, a spreadsheet or a picture, send transactions instead.'),
  transactions: z
    .array(
      z.object({
        date: day,
        description: z.string().trim().min(1).max(500).describe('What the statement says, word for word.'),
        amount: amount.describe('Always positive.'),
        type: z.enum(['expense', 'income']).describe('Money out, or money in such as a deposit, refund or card payment.'),
      })
    )
    .min(1)
    .max(1000)
    .optional()
    .describe('The transactions themselves, when there is no file text to send. Include every one, even two that look the same.'),
  file_account: name.optional().describe('Which account in the file to use, when the file holds more than one.'),
  positive_amounts: z.enum(['money_out', 'money_in']).optional().describe('What a positive amount in the file means. Send it only when asked to.'),
  historical: z.boolean().optional().describe('True keeps these from changing what is in the envelopes, for spending the balances already account for. False if left out.'),
});

/** Opens what the agent sent as one account's table, the same way the upload page would. */
async function openUpload(input: z.infer<typeof importedStatement>): Promise<StatementSource> {
  if (!input.file_text === !input.transactions) refuse('Send either file_text or transactions.');
  const fileName = input.file_name ?? 'AI upload';
  if (input.transactions) {
    const records = input.transactions.map((row) => ({ date: row.date, description: row.description, amount: row.type === 'income' ? row.amount : -row.amount }));
    const info = { key: 'list', label: fileName, kind: null, subtype: null, last4: null, bank: null, balance: null };
    // The agent listed each of these on purpose, so two that look alike are both real.
    const { rows, accepted, warnings } = buildAccount(info, records, { proven: true });
    return { ...info, fileName, format: 'csv', rows, accepted, warnings, labeled: true, leftOut: [] };
  }
  const sources = await openStatement(new File([input.file_text!], fileName), async () => {
    throw new FileReadError('A PDF can’t be sent as text. Read it and send its transactions instead.');
  }).catch((error) => {
    if (error instanceof FileReadError) return refuse(error.message);
    throw error;
  });
  if (sources.length === 1) return sources[0];
  const named = sources.map((source) => ({ ...source, name: source.label ?? source.fileName }));
  if (!input.file_account) refuse(`This file holds ${sources.length} accounts: ${list(named.map((source) => source.name))}. Send one at a time, with file_account.`);
  return pick(named, input.file_account!, 'account in this file');
}

export async function importStatement(reader: BudgetReader, input: z.infer<typeof importedStatement>) {
  const { db, budgetId } = reader;
  const place = pick(await loadPlaces(reader), input.account, 'account');
  const source = await openUpload(input);
  const reading = readStatement(source, {
    kind: place.kind === 'card' ? 'card' : 'bank',
    positive: input.positive_amounts ? (input.positive_amounts === 'money_in' ? 'in' : 'out') : null,
  });
  if (!reading.transactions.length || !reading.ready) {
    refuse('We couldn’t tell which columns hold the date, description and amount. Send the transactions as a list instead.');
  }
  if (!reading.signsSure) {
    const example = signExample(reading)!;
    refuse(`We couldn’t tell whether a positive amount in this file is money out or money in. Ask the person which way "${example.description}" for ${example.amount.toFixed(2)} on ${example.date} went, then send positive_amounts.`);
  }

  // The same upload always gets the same name, so sending it again can't add it twice.
  const batch = `manual-ai-${createHash('sha256').update(JSON.stringify([place.kind, place.id, reading.transactions.map((row) => row.hash)])).digest('hex').slice(0, 24)}`;
  const before = await rowsOf<{ id: number; status: string }>(db.from('queued_imports').select('id,status').eq('account_id', budgetId).like('source_batch_id', `${batch}%`));
  if (before.some((row) => row.status !== 'rejected')) {
    const waiting = before.filter((row) => WAITING.includes(row.status)).length;
    return {
      summary: 'These same transactions were already uploaded, so nothing was added.',
      added: 0,
      still_waiting_for_review: waiting,
      ...(waiting ? { next_step: 'Use get_waiting_imports, then review_imports.' } : {}),
    };
  }

  const fileName = source.label && source.label !== source.fileName ? `${source.fileName} (${source.label})` : source.fileName;
  const unreadable = reading.issues.filter((issue) => issue.kind === 'fix');
  const added = await queueTransactions({
    importSetupId: await getOrCreateManualImportSetup(budgetId),
    transactions: reading.transactions.map((row) => ({
      ...row,
      ...placeColumns(place),
      originalData: JSON.stringify({ ...JSON.parse(row.originalData), _uploadFileName: fileName }),
    })),
    sourceBatchId: before.length ? `${batch}-${Date.now()}` : batch,
    isHistorical: input.historical ?? false,
    csvData: source.rows,
    csvAnalysis: { ...reading.analysis, acceptedRows: source.accepted, rowsToFix: unreadable.length, notes: reading.warnings },
    csvFingerprint: reading.analysis.fingerprint,
    csvFileName: fileName,
    processingTasks: { ...initializeProcessingTasks('manual', true), import_defaults_assignment: true },
  });
  const duplicates = await findSavedDuplicates(db, budgetId, reading.transactions);
  const total = (type: string) => money(reading.transactions.reduce((sum, row) => sum + (row.transaction_type === type ? row.amount : 0), 0));
  return {
    summary: `Uploaded ${plural(added, 'transaction')} to ${place.name}. They are waiting for review and have not changed any balance.`,
    added,
    money_out: total('expense'),
    money_in: total('income'),
    likely_duplicates: duplicates.size,
    ...(unreadable.length
      ? { could_not_read: unreadable.slice(0, 20).map((issue) => ({ row: issue.original, problem: issue.message })), could_not_read_count: unreadable.length }
      : {}),
    ...(reading.warnings.length ? { notes: reading.warnings } : {}),
    next_step: 'Use get_waiting_imports to see them, then review_imports to put each one in an envelope.',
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
