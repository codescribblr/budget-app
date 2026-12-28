import { createHash } from 'node:crypto';
import { z } from 'zod';
import { buildAccount } from '@/lib/import/files/accounts';
import { FileReadError } from '@/lib/import/files/errors';
import { STILL_PENDING } from '@/lib/import/read-rows';
import { openStatement, readStatement, signExample, type StatementReading, type StatementSource } from '@/lib/import/statement';
import { cents } from '@/lib/new-look';
import { initializeProcessingTasks } from '@/lib/processing-tasks';
import { CHECK_SOURCES } from './account-status';
import { AHEAD, observedAt } from './change-balances';
import { amount, day } from './change-transactions';
import { list, loadPlaces, money, pick, placeColumns, plural, refuse, refuseWith, saveChanges, type Source, type Step } from './changes';
import type { BudgetReader } from './reads';
import { daysOfRow, fingerprints, loadKnownRows, matchUpload, type MatchedRow, type RowStatus, type UploadedRow } from './upload-matching';

const name = z.string().trim().min(1).max(200);
const total = z.number().min(0).max(999_999_999.99).multipleOf(0.01);
/** Most rows of each kind to list in a result. */
const LISTED = 200;

export const uploadedStatement = z.object({
  account: name.optional().describe('The bank account or credit card these transactions belong to. Use its exact name from get_accounts.'),
  account_kind: z.enum(['bank_account', 'credit_card']).optional().describe('Its kind in get_accounts. Send it with account_id.'),
  account_id: z.number().int().positive().optional().describe('Its id in get_accounts. Best for repeated work, because it stays the same after a rename.'),
  file_name: name.optional().describe('What to call this upload, such as the name of the file.'),
  file_text: z
    .string()
    .max(900_000)
    .optional()
    .describe('The whole text of a file downloaded from a bank: CSV, OFX, QFX, QBO, QIF or IIF. Copy it exactly. For a PDF, a spreadsheet or a picture, send transactions instead.'),
  transactions: z
    .array(
      z.object({
        date: day.optional().describe('The day of the purchase, or the only day the bank shows. Leave it out if the bank says that day is the posted date.'),
        posted_date: day.optional().describe('The day it posted, if the bank shows that. Send date, posted_date or both.'),
        description: z.string().trim().min(1).max(500).describe('What the statement says, word for word.'),
        amount: amount.describe('Always positive.'),
        type: z.enum(['expense', 'income']).describe('Money out, or money in such as a deposit, refund or card payment.'),
        bank_id: z.string().trim().min(1).max(200).optional().describe("The bank's own id or reference number for this transaction, if it shows one. Never an account or card number."),
        pending: z.boolean().optional().describe('True if the bank still shows it as pending. It is counted but not added.'),
      })
    )
    .min(1, { error: 'There is nothing to upload. If the bank showed no transactions on these days, send that with record_account_checks.' })
    .max(1000)
    .optional()
    .describe('The transactions themselves, when there is no file text to send. Send every one from each day, even ones you sent before and two that look the same.'),
  file_account: name.optional().describe('Which account in the file to use, when the file holds more than one.'),
  positive_amounts: z.enum(['money_out', 'money_in']).optional().describe('What a positive amount in the file means. Send it only when asked to.'),
  historical: z.boolean().optional().describe('True keeps these from changing what is in the envelopes, for spending the balances already account for. False if left out.'),
  expected_count: z.number().int().min(0).optional().describe('How many posted transactions you are sending, not counting pending ones. If Jarback reads a different number, nothing is saved.'),
  expected_money_out: total.optional().describe('What the posted ones that are money out add up to. Checked the same way.'),
  expected_money_in: total.optional().describe('What the posted ones that are money in add up to. Checked the same way.'),
  covers_from: day.optional().describe('Send covers_from, covers_to and expected_count when this holds every transaction the bank posted from one day through another. Jarback then remembers that those days were checked.'),
  covers_to: day.optional().describe('The last complete day. Usually yesterday, because today is not over.'),
  observed_at: observedAt.optional().describe('When you got these from the bank, such as 2026-03-04T07:45:00-05:00. Now, if left out.'),
  source: z.enum(CHECK_SOURCES).optional().describe('Where these came from.'),
  bring_back: z.boolean().optional().describe('True puts ones that were left out before back in the review queue. Send it only when the person asks for that.'),
  dry_run: z.boolean().optional().describe('True to see what would happen to each one without saving anything.'),
});
type Upload = z.infer<typeof uploadedStatement>;

async function findPlace(reader: BudgetReader, input: Upload): Promise<Source> {
  const places = await loadPlaces(reader);
  if (input.account_id === undefined) return input.account ? pick(places, input.account, 'account') : refuse('Send account_kind and account_id, or account.');
  if (!input.account_kind) refuse('Send account_kind with account_id.');
  const kind = input.account_kind === 'credit_card' ? 'card' : 'account';
  const place = places.find((one) => one.kind === kind && one.id === input.account_id);
  if (!place) return refuse(`No ${kind === 'card' ? 'credit card' : 'bank account'} has the id ${input.account_id}. Look it up again with get_accounts.`);
  if (input.account && input.account.toLowerCase() !== place.name.trim().toLowerCase()) refuse(`The account with id ${place.id} is named "${place.name}", not "${input.account}".`);
  return place;
}

/** Opens what the agent sent as one account's table, the same way the upload page would. */
async function openUpload(input: Upload): Promise<StatementSource> {
  const fileName = input.file_name ?? 'AI upload';
  if (input.transactions) {
    if (input.transactions.some((row) => !row.date && !row.posted_date)) refuse('Send date or posted_date for every transaction.');
    const records = input.transactions.filter((row) => !row.pending).map((row) => ({ date: (row.date ?? row.posted_date)!, description: row.description, amount: row.type === 'income' ? row.amount : -row.amount, id: row.bank_id }));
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

function readUpload(source: StatementSource, input: Upload, place: Source): StatementReading {
  const reading = readStatement(source, {
    kind: place.kind === 'card' ? 'card' : 'bank',
    positive: input.positive_amounts ? (input.positive_amounts === 'money_in' ? 'in' : 'out') : null,
  });
  // A list, or a file, can hold nothing but pending ones.
  if (!reading.transactions.length && (input.transactions || (reading.issues.length && reading.issues.every((issue) => issue.kind === 'left')))) return reading;
  if (!reading.transactions.length || !reading.ready) {
    const headings = reading.mapping.hasHeaders ? (source.rows[0] ?? []).filter((heading) => heading.trim()) : [];
    refuse(`We couldn’t tell which columns hold the date, description and amount.${headings.length ? ` The columns are ${list(headings)}.` : ''} Send the transactions as a list instead.`);
  }
  if (!reading.signsSure) {
    const example = signExample(reading)!;
    refuse(`We couldn’t tell whether a positive amount in this file is money out or money in. Find out which way "${example.description}" for ${example.amount.toFixed(2)} on ${example.date} went, then send positive_amounts.`);
  }
  return reading;
}

/** Which row of the table each transaction came from. Both are in the same order. */
function positions(source: StatementSource, reading: StatementReading): number[] {
  let at = 0;
  return reading.transactions.map((row) => {
    while (at < source.rows.length && JSON.stringify(source.rows[at]) !== row.originalData) at++;
    return at++;
  });
}

/** The days a check covers, or null when it names none. */
export function checkedDays({ covers_from, covers_to }: { covers_from?: string; covers_to?: string }, observedAt: string) {
  if (!covers_from && !covers_to) return null;
  if (!covers_from || !covers_to) return refuse('Send covers_from and covers_to together.');
  if (covers_from > covers_to) refuse('covers_from is after covers_to.');
  // It can already be the next day where the person is.
  if (covers_to > new Date(Date.parse(observedAt) + 14 * 3_600_000).toISOString().slice(0, 10)) refuse('covers_to is after the day you looked. The bank can only show days up to observed_at, which is now if you left it out.');
  return { covers_from, covers_to };
}

export async function uploadTransactions(reader: BudgetReader, input: Upload) {
  if (!input.file_text === !input.transactions) refuse('Send either file_text or transactions.');
  const observed_at = input.observed_at ?? new Date().toISOString();
  if (Date.parse(observed_at) > Date.now() + AHEAD) refuse(`observed_at is in the future. It is ${new Date().toISOString()} now.`);
  const covers = checkedDays(input, observed_at);
  if (covers && input.expected_count === undefined) refuse('Send expected_count with covers_from and covers_to, so Jarback can tell that every transaction arrived.');
  const place = await findPlace(reader, input);
  const source = await openUpload(input);
  const reading = readUpload(source, input, place);

  const at = positions(source, reading);
  const headings = reading.mapping.hasHeaders ? source.rows[0] : [];
  const posted = input.transactions?.filter((row) => !row.pending);
  const uploaded = reading.transactions.map((row, index): UploadedRow => {
    const original = Object.fromEntries((source.rows[at[index]] ?? []).flatMap((value, column) => (value ? [[headings[column]?.trim() || `Column ${column + 1}`, value]] : [])));
    const listed = posted?.[at[index] - 1];
    // Bank download files give the day it posted. "Date" alone could be either.
    const onlyPosted = source.format === 'ofx' || (listed && !listed.date);
    const { Date: shown, ...rest } = original;
    return {
      date: row.date, description: row.description, type: row.transaction_type, amount: row.amount,
      original: onlyPosted ? { 'Posted Date': shown, ...rest } : listed?.posted_date ? { ...original, 'Posted Date': listed.posted_date } : original,
    };
  });
  const prints = fingerprints(place, uploaded);
  const rows = uploaded.map((row, index) => ({ ...row, ...prints[index] }));

  const unreadable = reading.issues.filter((issue) => issue.kind === 'fix');
  const unsure = reading.issues.filter((issue) => issue.kind === 'check');
  const pending = (input.transactions?.length ?? 0) - (posted?.length ?? 0) + reading.issues.filter((issue) => issue.message === STILL_PENDING).length;
  const leftOut = reading.issues.filter((issue) => issue.kind === 'left' && issue.message !== STILL_PENDING);
  const sum = (type: string) => rows.reduce((all, row) => all + (row.type === type ? cents(row.amount) : 0), 0) / 100;
  const dates = rows.map((row) => row.date).sort();
  const problems = (issues: typeof unreadable) => issues.slice(0, 20).map((issue) => ({ row: issue.original, problem: issue.message }));
  const read = {
    account: place.name,
    account_kind: place.kind === 'card' ? 'credit_card' : 'bank_account',
    account_id: place.id,
    received: rows.length + pending + unreadable.length + leftOut.length,
    posted: rows.length,
    pending_not_added: pending,
    money_out: sum('expense'),
    money_in: sum('income'),
    ...(dates.length ? { first_date: dates[0], last_date: dates[dates.length - 1] } : {}),
    ...(unreadable.length ? { could_not_read: problems(unreadable), could_not_read_count: unreadable.length } : {}),
    ...(unsure.length ? { please_check: problems(unsure), please_check_count: unsure.length } : {}),
    ...(leftOut.length ? { not_transactions: problems(leftOut), not_transactions_count: leftOut.length } : {}),
    ...(reading.warnings.length ? { notes: reading.warnings } : {}),
  };
  const differs = [
    input.expected_count !== undefined && input.expected_count !== rows.length ? `${plural(input.expected_count, 'transaction')}, but we read ${rows.length}` : '',
    input.expected_money_out !== undefined && cents(input.expected_money_out) !== cents(read.money_out) ? `${input.expected_money_out.toFixed(2)} of money out, but we read ${read.money_out.toFixed(2)}` : '',
    input.expected_money_in !== undefined && cents(input.expected_money_in) !== cents(read.money_in) ? `${input.expected_money_in.toFixed(2)} of money in, but we read ${read.money_in.toFixed(2)}` : '',
  ].filter(Boolean);
  const shown = (found?: MatchedRow[]) => {
    const all = rows.map((row, index) => ({
      date: row.date, description: row.description, type: row.type, amount: row.amount,
      ...(found ? { status: found[index].status, ...(found[index].message ? { message: found[index].message } : {}) } : {}),
    }));
    // In a long list, what needs a look comes first.
    const order = ['likely_duplicate', 'new'];
    const place = (row: { status?: string }) => (order.indexOf(row.status ?? '') + order.length + 1) % (order.length + 1);
    return all.length > LISTED && found ? { transactions: [...all].sort((a, b) => place(a) - place(b)).slice(0, LISTED), more_transactions: all.length - LISTED } : { transactions: all.slice(0, LISTED) };
  };
  if (differs.length) refuseWith(`You expected ${differs.join('; ')}. Compare them with the bank and send it again.`, { ...read, ...shown() });

  // A file for other days, or one with a row nobody could read, can't show that these days are complete.
  const covered = (date: string) => !!covers && covers.covers_from <= date && date <= covers.covers_to;
  if (covers && rows.length && !rows.some((row) => daysOfRow(row).some(covered))) {
    refuseWith(`None of these are from ${covers.covers_from} through ${covers.covers_to}. Send the transactions from those days, or leave out covers_from and covers_to. If the bank showed none on those days, send that with record_account_checks.`, { ...read, ...shown() });
  }
  const complete = !!covers && !unreadable.length;

  const known = await loadKnownRows(reader, place, dates);
  const found = matchUpload(rows, known, (date) => complete && covered(date));
  const adding = rows.map((row, index) => ({ ...row, ...found[index], index })).filter((row) => row.status === 'new' || row.status === 'likely_duplicate');
  const returning = input.bring_back ? found.flatMap((row) => (row.status === 'left_out_before' && row.known?.id ? [row.known.id] : [])) : [];

  let added = adding.length;
  let broughtBack = returning.length;
  if (!input.dry_run) {
    const steps: Step[] = [];
    if (added || broughtBack) steps.push({ do: 'upload', upload: { rows: queueRows(place, input, reading, source, adding), file: fileDetails(source, reading, at, adding.map((row) => row.index), unreadable), bring_back: returning } });
    if (complete) {
      steps.push({
        do: 'checks',
        checks: [{ kind: read.account_kind, record_id: place.id, topic: 'transactions', result: 'verified', observed_at, ...covers, added, duplicates: rows.length - added, pending, source: input.source }],
      });
    }
    const [result] = steps.length ? await saveChanges(reader, steps, {}) : [];
    if (steps[0]?.do === 'upload') {
      const saved = new Set<string>(result.added);
      // Another upload added these while this one was being worked out.
      for (const row of adding) if (!saved.has(row.hash)) found[row.index] = { status: 'already_waiting', message: 'Another upload just added this one.' };
      added = saved.size;
      broughtBack = result.brought_back.length;
    }
  }

  // Nothing is left in the queue to bring back, so only the person can add these again.
  const deleted = input.bring_back ? found.filter((row) => row.status === 'left_out_before' && !row.known?.id).length : 0;
  const count = (status: RowStatus) => found.filter((row) => row.status === status).length;
  const skipped = rows.length - added - broughtBack;
  const did = input.dry_run ? 'would be' : added === 1 ? 'was' : 'were';
  return {
    summary: [
      added || !rows.length ? `${plural(added, 'transaction')} ${did} added to the review queue for ${place.name}.` : `Everything here was already in Jarback, so nothing ${input.dry_run ? 'would be' : 'was'} added for ${place.name}.`,
      deleted ? `${deleted} can’t be brought back, because the person deleted ${deleted === 1 ? 'it' : 'them'} from the review queue. They can add ${deleted === 1 ? 'it' : 'them'} in Jarback.` : '',
      broughtBack ? `${broughtBack} left out before ${input.dry_run ? 'would be' : broughtBack === 1 ? 'is' : 'are'} waiting for review again.` : '',
      added && skipped ? `${skipped} already in Jarback ${input.dry_run ? 'would be' : skipped === 1 ? 'was' : 'were'} skipped.` : '',
      count('likely_duplicate') ? `${count('likely_duplicate')} of the added ones may be duplicates.` : '',
      input.dry_run ? 'This was a dry run, so nothing was saved.' : 'No balance or envelope changed.',
    ].filter(Boolean).join(' '),
    dry_run: !!input.dry_run,
    saved: !input.dry_run && (added > 0 || broughtBack > 0 || complete),
    [input.dry_run ? 'would_add' : 'added']: added,
    ...(broughtBack ? { [input.dry_run ? 'would_bring_back' : 'brought_back']: broughtBack } : {}),
    likely_duplicates: count('likely_duplicate'),
    already_waiting: count('already_waiting'),
    already_saved: count('already_saved'),
    left_out_before: count('left_out_before') - broughtBack,
    ...read,
    checked_days: covers
      ? {
          from: covers.covers_from, to: covers.covers_to, recorded: complete && !input.dry_run,
          ...(complete ? {} : { why: `Jarback couldn’t read ${plural(unreadable.length, 'row')}, so these days still need a check. Send the transactions as a list, with the rows in could_not_read.` }),
        }
      : null,
    ...shown(found),
    ...(added && !input.dry_run ? { next_step: 'They wait for review. See them with get_waiting_imports.' } : {}),
  };
}

type Adding = UploadedRow & MatchedRow & { hash: string; index: number };

/** The rows the review queue gets. The same ones always share a batch name. */
function queueRows(place: Source, input: Upload, reading: StatementReading, source: StatementSource, adding: Adding[]) {
  const batch = `manual-ai-${createHash('sha256').update(JSON.stringify(adding.map((row) => row.hash))).digest('hex').slice(0, 24)}`;
  const { account_id, credit_card_id } = placeColumns(place);
  return adding.map((row) => ({
    transaction_date: row.date,
    description: row.description,
    merchant: reading.transactions[row.index].merchant,
    amount: money(row.amount),
    transaction_type: row.type,
    hash: row.hash,
    original_data: { ...row.original, _uploadFileName: uploadName(source), ...(row.message ? { _possibleDuplicate: row.message } : {}) },
    target_account_id: account_id,
    target_credit_card_id: credit_card_id,
    is_historical: input.historical ?? false,
    source_batch_id: batch,
  }));
}
const uploadName = (source: StatementSource) => (source.label && source.label !== source.fileName ? `${source.fileName} (${source.label})` : source.fileName);

/** What review keeps of the file: the rows that were added, and the ones a person may still be able to fix. */
function fileDetails(source: StatementSource, reading: StatementReading, at: number[], added: number[], unreadable: StatementReading['issues']) {
  const kept = [...(reading.mapping.hasHeaders ? [0] : []), ...added.map((index) => at[index]), ...unreadable.flatMap((issue) => issue.row ?? [])].sort((a, b) => a - b);
  const accepted = new Set(source.accepted);
  return {
    csv_data: kept.map((row) => source.rows[row]),
    csv_analysis: { ...reading.analysis, acceptedRows: kept.flatMap((row, index) => (accepted.has(row) ? [index] : [])), rowsToFix: unreadable.length, notes: reading.warnings },
    csv_fingerprint: reading.analysis.fingerprint,
    csv_file_name: uploadName(source),
    processing_tasks: { ...initializeProcessingTasks('manual', true), import_defaults_assignment: true },
  };
}
