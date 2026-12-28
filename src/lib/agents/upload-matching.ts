import { createHash } from 'node:crypto';
import { descriptionsMatchForDuplicate, normalizeComparableDescription } from '@/lib/duplicate-matching';
import { parseStatementDate } from '@/lib/import/files/dates';
import { livelyDescription } from '@/lib/import/files/lively';
import { cents } from '@/lib/new-look';
import { fetchAllPages } from '@/lib/supabase/fetch-all-pages';
import { shiftDay } from './account-status';
import { rowsOf, type Source } from './changes';
import type { BudgetReader } from './reads';

/**
 * Tells whether an uploaded transaction is already in Jarback. One is skipped only when
 * the account, days, direction, amount and wording leave no doubt, and each one in Jarback
 * accounts for one in the upload, so two real coffees stay two. Anything less certain is
 * added with a warning, because a copy can be left out but a skipped one is never seen.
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
/** One way a bank, a file or a person wrote a transaction. */
export interface Look {
  hash: string | null;
  /** Null when it was not kept. */
  type: Direction | null;
  amount: number;
  days: Days;
  description: string;
  descriptions: Set<string>;
  merchant: string | null;
  reference: string | null;
}
/** One transaction in Jarback, which can have come in more than once. */
export interface KnownRow {
  id: number | null;
  status: Exclude<RowStatus, 'new' | 'likely_duplicate'>;
  /** How it looks in Jarback now, then every way it came in. */
  looks: Look[];
  /** False when it names no account, so it may belong to another one. */
  sameAccount: boolean;
  /** False when a bank feed or a person added it, whose dates and wording can differ. */
  uploaded: boolean;
  /** It was added with a warning, and nobody has said yet whether it is a transaction of its own. */
  unsure?: boolean;
}
export interface MatchedRow { status: RowStatus; message?: string; known?: KnownRow }

/** A bank can show the day of a purchase, the day it posted, or one date that could be either. */
export interface Days { shown: string; purchased: string | null; posted: string | null }

const plainKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');
const REFERENCES = ['fitid', 'transactionid', 'bankreference', 'referencenumber', 'referenceno'];
const DESCRIPTIONS = ['description', 'payee', 'name', 'originaldescription'];
const PURCHASED = ['transactiondate', 'transdate', 'purchasedate', 'authorizeddate'];
const POSTED = ['postdate', 'posteddate', 'postingdate'];

function columns(original: unknown): [string, string][] {
  if (!original || typeof original !== 'object' || Array.isArray(original)) return [];
  return Object.entries(original).flatMap(([key, value]) => (typeof value === 'string' || typeof value === 'number' ? [[plainKey(key), String(value).trim()] as [string, string]] : []));
}
const valuesOf = (original: unknown, keys: string[]) => columns(original).filter(([key, value]) => value && keys.includes(key)).map(([, value]) => value);
/** The bank's own id for a transaction. A short one, or one such as "0000000000", is no id. */
const referenceOf = (original: unknown) => valuesOf(original, REFERENCES).find((value) => value.length >= 5 && /\d/.test(value) && !/^(.)\1*$/.test(value))?.toLowerCase() ?? null;

/** Every way the bank worded it. A Lively file words it in two columns. */
const wordingOf = (original: unknown) => {
  const [name, detail] = [['transactionname'], ['transactiondescription1']].map((key) => valuesOf(original, key)[0]);
  return [...valuesOf(original, DESCRIPTIONS), ...(name && detail ? [livelyDescription(name, detail)] : [])];
};

const dayIn = (original: unknown, keys: string[]) => valuesOf(original, keys).map((value) => parseStatementDate(value)).find(Boolean) ?? null;
function daysOf(original: unknown, shown: string): Days {
  const read = (keys: string[]) => dayIn(original, keys);
  const date = read(['date']);
  const posted = read(POSTED);
  // The script that did this job before kept the day of the purchase.
  const purchased = read(PURCHASED) ?? (posted || columns(original).some(([key]) => key === 'bankactivitysource') ? date : null);
  return { shown, purchased, posted };
}
const allDays = ({ shown, purchased, posted }: Days) => (purchased || posted ? [...new Set([purchased, posted].filter((day) => day !== null))] : [shown]);
/**
 * Whether two rows are surely from the same day. Two identical purchases can be made on one
 * day and post on different ones, so a day that could mean something else proves nothing.
 */
function surelySameDay(a: Days, b: Days, wholeDay: (date: string) => boolean) {
  if (a.posted && b.posted) return a.posted === b.posted && (!a.purchased || !b.purchased || a.purchased === b.purchased);
  if (a.purchased && b.purchased) return a.purchased === b.purchased && wholeDay(a.purchased);
  const [one, other] = [allDays(a), allDays(b)];
  return one.length === 1 && other.length === 1 && one[0] === other[0];
}
const sharesDay = (a: Days, b: Days) => allDays(a).some((day) => allDays(b).includes(day));
const daysApart = (a: Days, b: Days) => Math.min(...allDays(a).flatMap((one) => allDays(b).map((other) => Math.abs(Date.parse(one) - Date.parse(other)) / 86_400_000)));
/** Whether they came from files that say different things about the day. */
const otherLayout = (a: Days, b: Days) => !a.purchased !== !b.purchased || !a.posted !== !b.posted;

/** Every day a row names. */
export const daysOfRow = (row: UploadedRow) => allDays(daysOf(row.original, row.date));

/** What makes each row itself. The same one in a later download always gets the same. */
export function fingerprints(place: Pick<Source, 'kind' | 'id'>, rows: UploadedRow[]): { hash: string; repeat: number }[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    // The days and the wording stay in even with an id, because some banks use an id again.
    const days = daysOfRow(row);
    const key = JSON.stringify([place.kind, place.id, days, row.type, cents(row.amount), normalizeComparableDescription(row.description), referenceOf(row.original)]);
    const repeat = (seen.get(key) ?? 0) + 1;
    seen.set(key, repeat);
    return { hash: `bank:${createHash('sha256').update(`${key}#${repeat}`).digest('hex')}`, repeat };
  });
}

const WHERE: Record<KnownRow['status'], string> = { already_waiting: 'waiting for review', already_saved: 'already saved', left_out_before: 'left out before' };
/** How many days apart the same transaction can be when a feed, a person or another kind of file dates it. */
const NEARBY = 7;

/** @param wholeDay Whether the upload holds everything posted that day. */
export function matchUpload(rows: (UploadedRow & { hash: string; repeat: number })[], here: KnownRow[], wholeDay: (date: string) => boolean): MatchedRow[] {
  const found: (MatchedRow | undefined)[] = rows.map(() => undefined);
  const byHash = new Map<string, KnownRow>();
  const byAmount = new Map<number, { one: KnownRow; look: Look }[]>();
  const holders = new Map<string, Set<KnownRow>>();
  for (const one of here) {
    for (const look of one.looks) {
      if (look.hash) byHash.set(look.hash, one);
      byAmount.set(cents(look.amount), [...(byAmount.get(cents(look.amount)) ?? []), { one, look }]);
      if (look.reference && !one.unsure) holders.set(look.reference, (holders.get(look.reference) ?? new Set()).add(one));
    }
  }
  const used = new Set<KnownRow>();
  const references = rows.map((row) => referenceOf(row.original));
  const days = rows.map((row) => daysOf(row.original, row.date));
  /** Whether only one transaction here and one there have this id. */
  const unique = (reference: string) => holders.get(reference)?.size === 1 && references.filter((one) => one === reference).length === 1;
  /** Gives each row without an answer the first unused match, so one in Jarback never explains two in the upload. */
  const pass = (answer: (row: UploadedRow, one: KnownRow, look: Look, at: number) => string | true | false) =>
    rows.forEach((row, at) => {
      if (found[at]) return;
      for (const { one, look } of byAmount.get(cents(row.amount)) ?? []) {
        const result = !used.has(one) && (!look.type || look.type === row.type) && answer(row, one, look, at);
        if (!result) continue;
        used.add(one);
        found[at] = result === true ? { status: one.status, known: one } : { status: 'likely_duplicate', message: `${result} "${one.looks[0].description}" on ${one.looks[0].days.shown}, which was ${WHERE[one.status]}.`, known: one };
        return;
      }
    });

  rows.forEach((row, at) => {
    const one = byHash.get(row.hash);
    if (!one || used.has(one)) return;
    used.add(one);
    found[at] = { status: one.status, known: one };
  });
  // The person already said that one with a warning was a copy, so it explains nothing but itself.
  for (const one of here) if (one.unsure && one.status === 'left_out_before') used.add(one);

  const sameWords = (row: UploadedRow, look: Look) => look.descriptions.has(normalizeComparableDescription(row.description));
  const alike = (row: UploadedRow, look: Look) => sameWords(row, look) || descriptionsMatchForDuplicate({ description: look.description, merchantName: look.merchant }, { description: row.description });
  pass((row, one, look, at) => {
    if (!one.sameAccount || one.unsure) return false;
    const reference = references[at];
    if (reference && reference === look.reference && unique(reference)) return sharesDay(days[at], look.days) && alike(row, look);
    // Two ids are two transactions, unless the bank gave this one a new id: a complete day has no room for both.
    if (reference && look.reference && reference !== look.reference && !wholeDay(days[at].posted ?? days[at].shown)) return false;
    return sameWords(row, look) && surelySameDay(days[at], look.days, wholeDay);
  });
  pass((_row, _one, look, at) => !!references[at] && references[at] === look.reference && "The bank's reference is the same as for");
  pass((row, one, look, at) => sharesDay(days[at], look.days) && (one.status === 'left_out_before' ? sameWords(row, look) : alike(row, look)) && 'Same day and amount as');
  pass((_row, one, look, at) => one.sameAccount && one.status !== 'left_out_before' && sharesDay(days[at], look.days) && 'Same day and amount as');
  for (let gap = 1; gap <= NEARBY; gap++) {
    pass((row, one, look, at) =>
      one.status !== 'left_out_before' && (!one.uploaded || otherLayout(days[at], look.days)) && daysApart(days[at], look.days) === gap && alike(row, look) && 'Same amount and a similar description as');
  }
  return rows.map((row, at) => found[at] ?? (row.repeat > 1 && references[at] ? { status: 'likely_duplicate', message: "The bank's reference is in this upload more than once." } : { status: 'new' }));
}

const QUEUE_STATUS: Record<string, KnownRow['status']> = { imported: 'already_saved', rejected: 'left_out_before' };
/** Someone can change a date while reviewing, so look a little further than the upload goes. */
const AROUND = 45;
const plainHash = (hash: string | null | undefined) => hash?.split(':separate:')[0] ?? null;

function lookOf(row: { hash?: string | null; type: Direction | null; amount: unknown; date: string; description: string; merchant?: string | null; original?: unknown }): Look {
  const { original } = row;
  return {
    hash: row.hash ?? null,
    type: row.type,
    amount: Number(row.amount),
    // What the bank wrote, in case a person changed it while reviewing.
    days: daysOf(original, dayIn(original, ['date']) ?? row.date),
    description: row.description,
    descriptions: new Set([row.description, ...wordingOf(original)].map(normalizeComparableDescription)),
    merchant: row.merchant ?? null,
    reference: referenceOf(original),
  };
}

/** Everything in Jarback that an upload to this account could repeat. */
export async function loadKnownRows({ db, budgetId }: BudgetReader, place: Source, dates: string[]): Promise<KnownRow[]> {
  if (!dates.length) return [];
  const sorted = [...dates].sort();
  const from = shiftDay(sorted[0], -AROUND);
  const to = shiftDay(sorted[sorted.length - 1], AROUND);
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

  const cameAs = new Map<number, any[]>();
  for (const row of queued) if (row.imported_transaction_id) cameAs.set(row.imported_transaction_id, [...(cameAs.get(row.imported_transaction_id) ?? []), row]);
  const queueLook = (row: any) =>
    lookOf({ hash: row.hash, type: row.transaction_type, amount: row.amount, date: row.transaction_date, description: row.description, merchant: row.merchant, original: row.original_data });
  const fromFeed = (hash: unknown) => String(hash).startsWith('plaid:');
  const savedIds = new Set(saved.map((row) => row.id));
  return [
    ...saved.map((row): KnownRow => {
      const imports = (row.imported_transaction_links ?? []).flatMap((link: any) => link.imported_transactions ?? []);
      const queue = cameAs.get(row.id) ?? [];
      const inQueue = new Set(queue.map((one) => plainHash(one.hash)));
      const own = { type: row.transaction_type, amount: row.total_amount, date: row.date };
      return {
        id: null, status: 'already_saved', sameAccount: !!(row.account_id || row.credit_card_id),
        uploaded: [...imports, ...queue].some((one) => !fromFeed(one.hash)),
        looks: [
          lookOf({ ...own, description: row.description, merchant: row.merchant_groups?.display_name }),
          ...queue.map(queueLook),
          ...imports.filter((one: any) => !inQueue.has(plainHash(one.hash))).map((one: any) => lookOf({ ...own, hash: plainHash(one.hash), description: one.description, original: one.metadata?.originalRow })),
        ],
      };
    }),
    ...queued.filter((row) => !savedIds.has(row.imported_transaction_id)).map((row): KnownRow => ({
      id: row.id,
      // One a person called a copy of a saved transaction names that one.
      status: row.imported_transaction_id ? 'already_saved' : (QUEUE_STATUS[row.status] ?? 'already_waiting'),
      sameAccount: !!(row.target_account_id || row.target_credit_card_id), uploaded: !fromFeed(row.hash),
      unsure: row.status !== 'imported' && !row.imported_transaction_id && !!row.original_data?._possibleDuplicate,
      looks: [queueLook(row)],
    })),
    ...remembered.flatMap((row): KnownRow[] => {
      // The script that did this job before named each batch after its account. Others don't say.
      const [, kind, id] = /^bank-activity-(checking|savings|credit_card)-(\d+)-/.exec(row.metadata?.batchId ?? '') ?? [];
      const sameAccount = Number(id) === place.id && (kind === 'credit_card') === (place.kind === 'card');
      if (id && !sameAccount) return [];
      return [{
        id: null, status: 'left_out_before', sameAccount, uploaded: true,
        looks: [lookOf({ hash: plainHash(row.hash), type: null, amount: row.amount, date: row.transaction_date, description: row.description })],
      }];
    }),
  ];
}
