import { createHash } from 'node:crypto';
import { descriptionsMatchForDuplicate, normalizeComparableDescription } from '@/lib/duplicate-matching';
import { parseStatementDate } from '@/lib/import/files/dates';
import { cents } from '@/lib/new-look';
import { fetchAllPages } from '@/lib/supabase/fetch-all-pages';
import { rowsOf, type Source } from './changes';
import type { BudgetReader } from './reads';

/**
 * Tells whether an uploaded transaction is already in Jarback. One is skipped only when
 * the account, day, direction, amount and description are all the same, and each one in
 * Jarback accounts for one in the upload, so two real coffees stay two. Anything less
 * certain is added with a flag, for a person to decide.
 */
export type RowStatus = 'new' | 'likely_duplicate' | 'already_waiting' | 'already_saved' | 'left_out_before';
type Direction = 'income' | 'expense';

export interface UploadedRow {
  date: string;
  description: string;
  type: Direction;
  amount: number;
  /** The row as the bank wrote it, by column name. */
  original: Record<string, unknown>;
}
export interface KnownRow {
  id: number | null;
  hash: string | null;
  status: Exclude<RowStatus, 'new' | 'likely_duplicate'>;
  /** Null when it was not kept. */
  type: Direction | null;
  amount: number;
  date: string;
  days: Days;
  description: string;
  descriptions: Set<string>;
  merchant: string | null;
  reference: string | null;
  /** False when it names no account, so it may belong to another one. */
  sameAccount: boolean;
  /** False when a bank feed or a person added it, whose dates and wording can differ. */
  uploaded: boolean;
}
export interface MatchedRow { status: RowStatus; message?: string; known?: KnownRow }

/** A bank can show the day of a purchase, the day it posted, or one date that could be either. */
interface Days { shown: string; purchased: string | null; posted: string | null }

const plainKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');
const REFERENCES = ['fitid', 'transactionid', 'bankreference', 'referencenumber', 'referenceno'];
const DESCRIPTIONS = ['description', 'payee', 'name', 'originaldescription'];
const PURCHASED = ['transactiondate', 'transdate', 'purchasedate'];
const POSTED = ['postdate', 'posteddate', 'postingdate'];

function columns(original: unknown): [string, string][] {
  if (!original || typeof original !== 'object' || Array.isArray(original)) return [];
  return Object.entries(original).flatMap(([key, value]) => (typeof value === 'string' || typeof value === 'number' ? [[plainKey(key), String(value).trim()] as [string, string]] : []));
}
const valuesOf = (original: unknown, keys: string[]) => columns(original).filter(([key, value]) => value && keys.includes(key)).map(([, value]) => value);
/** The bank's own id for a transaction. A short one, such as "0", is no id. */
const referenceOf = (original: unknown) => valuesOf(original, REFERENCES).find((value) => value.length >= 5 && /\d/.test(value))?.toLowerCase() ?? null;

const dayIn = (original: unknown, keys: string[]) => valuesOf(original, keys).map((value) => parseStatementDate(value)).find(Boolean) ?? null;
function daysOf(original: unknown, shown: string): Days {
  const read = (keys: string[]) => dayIn(original, keys);
  const date = read(['date']);
  const posted = read(POSTED);
  // The script that did this job before kept the day of the purchase.
  const purchased = read(PURCHASED) ?? (posted || columns(original).some(([key]) => key === 'bankactivitysource') ? date : null);
  return { shown, purchased, posted };
}
/** Compares the same kind of date when it can. */
function sameDay(a: Days, b: Days) {
  if (a.purchased && b.purchased) return a.purchased === b.purchased;
  if (a.posted && b.posted) return a.posted === b.posted;
  return (a.purchased ?? a.shown) === (b.purchased ?? b.shown);
}
const anySameDay = (a: Days, b: Days) => [a.shown, a.purchased, a.posted].some((day) => day && [b.shown, b.purchased, b.posted].includes(day));

/** What makes each row itself. The same one in a later download always gets the same. */
export function fingerprints(place: Pick<Source, 'kind' | 'id'>, rows: UploadedRow[]): { hash: string; repeat: number }[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    // The day stays in, because some banks use an id again.
    const reference = referenceOf(row.original);
    const { purchased, shown } = daysOf(row.original, row.date);
    const key = JSON.stringify([place.kind, place.id, purchased ?? shown, row.type, cents(row.amount), reference ? `id:${reference}` : `text:${normalizeComparableDescription(row.description)}`]);
    const repeat = (seen.get(key) ?? 0) + 1;
    seen.set(key, repeat);
    return { hash: `bank:${createHash('sha256').update(`${key}#${repeat}`).digest('hex')}`, repeat };
  });
}

const WHERE: Record<KnownRow['status'], string> = { already_waiting: 'waiting for review', already_saved: 'already saved', left_out_before: 'left out before' };
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
/** How far a bank feed's or a person's date can be from the bank's own. */
const NEARBY = 3;

/** @param wholeDay Whether the upload holds everything posted that day. */
export function matchUpload(rows: (UploadedRow & { hash: string; repeat: number })[], known: KnownRow[], wholeDay: (date: string) => boolean): MatchedRow[] {
  const found: (MatchedRow | undefined)[] = rows.map(() => undefined);
  const byHash = new Map(known.filter((one) => one.hash).map((one) => [one.hash!, one]));
  const byAmount = new Map<number, KnownRow[]>();
  for (const one of known) byAmount.set(cents(one.amount), [...(byAmount.get(cents(one.amount)) ?? []), one]);
  const used = new Set<KnownRow>();
  const references = rows.map((row) => referenceOf(row.original));
  const days = rows.map((row) => daysOf(row.original, row.date));
  /** Gives each row without an answer the first unused match, so one in Jarback never explains two in the upload. */
  const pass = (answer: (row: UploadedRow, one: KnownRow, at: number) => Omit<MatchedRow, 'known'> | null) =>
    rows.forEach((row, at) => {
      if (found[at]) return;
      for (const one of byAmount.get(cents(row.amount)) ?? []) {
        const result = used.has(one) || (one.type && one.type !== row.type) ? null : answer(row, one, at);
        if (!result) continue;
        used.add(one);
        found[at] = { ...result, known: one };
        return;
      }
    });

  rows.forEach((row, at) => {
    const one = byHash.get(row.hash);
    if (!one || used.has(one)) return;
    used.add(one);
    found[at] = { status: one.status, known: one };
  });
  pass((row, one, at) => {
    const reference = references[at];
    if (!one.sameAccount || !sameDay(days[at], one.days) || !one.descriptions.has(normalizeComparableDescription(row.description))) return null;
    // Two ids are two transactions, unless the bank gave this one a new id: a complete day has no room for both.
    if (reference && one.reference && reference !== one.reference && !wholeDay(row.date)) return null;
    return { status: one.status };
  });
  const likely = (why: string) => ({ status: 'likely_duplicate' as const, message: why });
  const named = (one: KnownRow) => `"${one.description}" on ${one.date}, which was ${WHERE[one.status]}`;
  pass((_row, one, at) => (references[at] && references[at] === one.reference ? likely(`The bank's reference is the same as for ${named(one)}.`) : null));
  const alike = (row: UploadedRow, one: KnownRow) => descriptionsMatchForDuplicate({ description: one.description, merchantName: one.merchant }, { description: row.description });
  pass((row, one, at) => (one.status !== 'left_out_before' && ((one.sameAccount && one.date === row.date) || (anySameDay(days[at], one.days) && alike(row, one))) ? likely(`Same day and amount as ${named(one)}.`) : null));
  pass((row, one) =>
    one.status !== 'left_out_before' && !one.uploaded && daysApart(one.date, row.date) <= NEARBY && alike(row, one)
      ? likely(`Same amount and a similar description as ${named(one)}.`)
      : null
  );
  return rows.map((row, at) => found[at] ?? (row.repeat > 1 && references[at] ? likely("The bank's reference is in this upload more than once.") : { status: 'new' }));
}

const QUEUE_STATUS: Record<string, KnownRow['status']> = { imported: 'already_saved', rejected: 'left_out_before' };
/** Someone can change a date while reviewing, so look a little further than the upload goes. */
const AROUND = 45;
const plainHash = (hash: string | null | undefined) => hash?.split(':separate:')[0] ?? null;

function knownRow(row: { date: string; description: string; amount: unknown; original?: unknown } & Pick<KnownRow, 'id' | 'hash' | 'status' | 'type' | 'merchant' | 'sameAccount' | 'uploaded'>): KnownRow {
  const { original, ...rest } = row;
  return {
    ...rest,
    amount: Number(row.amount),
    // What the bank wrote, in case a person changed it while reviewing.
    days: daysOf(original, dayIn(original, ['date']) ?? row.date),
    descriptions: new Set([row.description, ...valuesOf(original, DESCRIPTIONS)].map(normalizeComparableDescription)),
    reference: referenceOf(original),
  };
}

/** Everything in Jarback that an upload to this account could repeat. */
export async function loadKnownRows({ db, budgetId }: BudgetReader, place: Source, dates: string[]): Promise<KnownRow[]> {
  if (!dates.length) return [];
  const sorted = [...dates].sort();
  const shift = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
  const from = shift(sorted[0], -AROUND);
  const to = shift(sorted[sorted.length - 1], AROUND);
  const [bank, card] = ['account_id', 'credit_card_id'];
  const column = place.kind === 'card' ? card : bank;
  /** This account's, and any that name no account. */
  const here = (prefix = '') => `${prefix}${column}.eq.${place.id},and(${prefix}${bank}.is.null,${prefix}${card}.is.null)`;
  const [queued, saved, remembered] = await Promise.all([
    fetchAllPages((start, end) =>
      rowsOf(
        db
          .from('queued_imports')
          .select('id,hash,status,transaction_date,description,merchant,amount,transaction_type,original_data,imported_transaction_id,source_batch_id,target_account_id,target_credit_card_id')
          .eq('account_id', budgetId)
          .or(here('target_'))
          .gte('transaction_date', from)
          .lte('transaction_date', to)
          .order('id')
          .range(start, end)
      )
    ),
    fetchAllPages((start, end) =>
      rowsOf(
        db
          .from('transactions')
          .select('id,date,description,total_amount,transaction_type,account_id,credit_card_id,merchant_groups(display_name),imported_transaction_links(imported_transactions(hash,description,metadata))')
          .eq('budget_account_id', budgetId)
          // The server's client can see every budget, so hold linked records to this one.
          .eq('merchant_groups.account_id', budgetId)
          .or(here())
          .gte('date', from)
          .lte('date', to)
          .order('id')
          .range(start, end)
      )
    ),
    // Ones a person deleted from the review queue.
    fetchAllPages((start, end) =>
      rowsOf(
        db
          .from('imported_transactions')
          .select('id,hash,transaction_date,description,amount,metadata')
          .eq('account_id', budgetId)
          .contains('metadata', { deletedFromQueue: true })
          .gte('transaction_date', from)
          .lte('transaction_date', to)
          .order('id')
          .range(start, end)
      )
    ),
  ]);

  const inQueue = new Set(queued.map((row) => row.imported_transaction_id).filter(Boolean));
  return [
    ...queued.map((row) =>
      knownRow({
        id: row.id, hash: row.hash, status: QUEUE_STATUS[row.status] ?? 'already_waiting', type: row.transaction_type, amount: row.amount, merchant: row.merchant,
        date: row.transaction_date, description: row.description, original: row.original_data,
        sameAccount: !!(row.target_account_id || row.target_credit_card_id), uploaded: !String(row.hash).startsWith('plaid:'),
      })
    ),
    // One that came through the queue is already above.
    ...saved.filter((row) => !inQueue.has(row.id)).map((row) => {
      const imports = (row.imported_transaction_links ?? []).flatMap((link: any) => link.imported_transactions ?? []);
      const first = imports[0];
      return knownRow({
        id: null, hash: plainHash(imports.find((one: any) => one.hash?.startsWith('bank:'))?.hash), status: 'already_saved', type: row.transaction_type, amount: row.total_amount,
        merchant: row.merchant_groups?.display_name ?? null, date: row.date, description: row.description,
        original: { ...first?.metadata?.originalRow, ...(first ? { name: first.description } : {}) },
        sameAccount: !!(row.account_id || row.credit_card_id), uploaded: !!first && !first.hash?.startsWith('plaid:'),
      });
    }),
    ...remembered.map((row) => {
      // The script that did this job before named each batch after its account.
      const [, kind, id] = /^bank-activity-(checking|savings|credit_card)-(\d+)-/.exec(row.metadata?.batchId ?? '') ?? [];
      return knownRow({
        id: null, hash: plainHash(row.hash), status: 'left_out_before', type: null, amount: row.amount, merchant: null, date: row.transaction_date, description: row.description,
        sameAccount: Number(id) === place.id && (kind === 'credit_card') === (place.kind === 'card'), uploaded: true,
      });
    }),
  ];
}
