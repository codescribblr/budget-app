import { z } from 'zod';
import { ExternalApiValidationError } from '@/lib/external-api/query-helpers';
import { ACCOUNT_KINDS, CHECK_SOURCES, dayOf, describeAccounts, loadFeeds, loadLatestChecks, shiftDay, type AccountCheck, type AccountKind, type AccountRecord } from './account-status';
import { AHEAD, findAccount, observedAt } from './change-balances';
import { day } from './change-transactions';
import { plural, refuse, rowsOf, sameMoney, saveChanges } from './changes';
import { loadBalances, type BudgetReader } from './reads';
import { checkedDays } from './upload-transactions';

type Topic = AccountCheck['topic'];
interface Days { from: string; to: string }

/** How far back to look for days nobody checked. */
const LOOK_BACK = 90;
/** Where to start with an account that was never checked. */
const FIRST_LOOK = 30;
/**
 * A site can list a purchase under the day it was made, and only once it posts. That can
 * take more than a week, so look again at days already checked. Sending a day twice is safe.
 */
const LATE = 10;
/** Assets a bank or a broker shows a balance for. */
const AT_A_BANK = new Set(['investment', 'cryptocurrency', 'insurance']);

export const accountsToCheck = z.object({
  today: day.optional().describe('The person’s current date, if you know it. Transactions are due through the day before.'),
  balance_days: z.number().int().min(0).max(60).optional().describe('How many days old a bank account or card balance you checked may be. 0 if left out, so it is due once a day.'),
  loan_and_asset_days: z.number().int().min(0).max(366).optional().describe('The same for loans and other assets. 7 if left out.'),
  feed_days: z.number().int().min(0).max(30).optional().describe('How many days old what a bank feed brought in may be. 2 if left out.'),
});
export interface Limits { today: string; balance_days: number; loan_and_asset_days: number; feed_days: number }

/** Days through `to` that nobody checked, from the first one checked or the last 30 days, whichever is earlier. */
export function uncheckedDays(checked: Days[], today: string, to: string): Days[] {
  const sorted = [...checked].sort((a, b) => (a.from < b.from ? -1 : 1));
  const oldest = shiftDay(today, -LOOK_BACK);
  const first = [shiftDay(today, -FIRST_LOOK), ...sorted.map((range) => range.from)].sort()[0];
  let next = first > oldest ? first : oldest;
  const missed: Days[] = [];
  for (const range of sorted) {
    if (range.from > next) missed.push({ from: next, to: shiftDay(range.from, -1) });
    if (range.to >= next) next = shiftDay(range.to, 1);
  }
  if (next <= to) missed.push({ from: next, to });
  return missed.filter((range) => range.from <= to).map((range) => (range.to > to ? { from: range.from, to } : range));
}

const seenAt = (check: AccountCheck) => Date.parse(check.observed_at ?? check.checked_at);
const seenText = (check?: AccountCheck) => (check ? new Date(seenAt(check)).toISOString() : null);
function latest(checks: AccountCheck[], { kind, id }: AccountRecord, topic: Topic) {
  const last = (result: AccountCheck['result']) => checks.find((one) => one.kind === kind && one.record_id === id && one.topic === topic && one.result === result);
  const [verified, failed, skip, resume] = [last('verified'), last('failed'), last('skip'), last('resume')];
  return {
    verified,
    // A problem is over once a later look worked.
    problem: failed && (!verified || seenAt(failed) > seenAt(verified)) ? failed : undefined,
    skip: skip && (!resume || skip.id > resume.id) ? skip : undefined,
  };
}

/**
 * "due" needs a look at the bank. "unknown" does too, because the bank feed works but
 * can't say how old its data is. "not_needed" has nothing at a bank to compare with.
 */
type Need = 'current' | 'due' | 'unknown' | 'skipped' | 'not_needed';
interface TopicNeed { status: Need; why: string }

const older = (a: string | null, b: string | null) => (a && b ? (Date.parse(a) < Date.parse(b) ? a : b) : null);
const onDay = (time: string) => dayOf(new Date(time));

/** Reasons that need no look at any check. */
function settled(record: AccountRecord, { skip }: ReturnType<typeof latest>): TopicNeed | null {
  if (skip) return { status: 'skipped', why: skip.note ? `The person asked to skip it: ${skip.note}` : 'The person asked to skip it.' };
  if (record.kind === 'bank_account' && record.row.account_type === 'cash') return { status: 'not_needed', why: 'It is cash, so no bank shows it.' };
  return null;
}

function balanceNeed(record: AccountRecord, checks: ReturnType<typeof latest>, limits: Limits): TopicNeed {
  const { feed, kind, row } = record;
  const { verified } = checks;
  const done = settled(record, checks);
  if (done) return done;
  if (row.rentcast_enabled) return { status: 'not_needed', why: 'Its value updates itself.' };
  if (kind === 'other_asset' && !verified && !AT_A_BANK.has(row.asset_type)) return { status: 'not_needed', why: 'It isn’t the kind of asset a bank shows a balance for.' };

  const days = kind === 'loan' || kind === 'other_asset' ? limits.loan_and_asset_days : limits.balance_days;
  const seen = verified && onDay(verified.observed_at!);
  const changedSince = verified && row.updated_at && Date.parse(row.updated_at) > Date.parse(verified.checked_at) && !sameMoney(verified.balance, record.balance);
  if (seen && seen >= shiftDay(limits.today, -days) && !changedSince) return { status: 'current', why: `Checked at the bank on ${seen}.` };
  if (feed.updates_balance && record.feed_agrees === false) return { status: 'due', why: 'The bank feed last showed another balance.' };
  if (feed.updates_balance) {
    const fed = feed.balance_as_of && onDay(feed.balance_as_of);
    const fresh = shiftDay(limits.today, -limits.feed_days);
    if (fed && fed >= fresh) return { status: 'current', why: `The bank feed updated it on ${fed}.` };
    if (!fed && feed.state === 'connected' && feed.last_transaction_sync && onDay(feed.last_transaction_sync) >= fresh) {
      return { status: 'unknown', why: 'The bank feed works, but doesn’t say how old this balance is.' };
    }
    return { status: 'due', why: fed ? `The bank feed last updated it on ${fed}.` : 'The bank feed isn’t updating it.' };
  }
  if (seen) return { status: 'due', why: changedSince ? `It was changed after it was checked on ${seen}.` : `Last checked at the bank on ${seen}.` };
  return { status: 'due', why: feed.updates_transactions ? 'Never checked at the bank. Its bank feed updates only transactions.' : 'Never checked at the bank.' };
}

interface TransactionNeed extends TopicNeed { unchecked_days?: Days[]; check_days?: Days }
function transactionNeed(record: AccountRecord, checks: ReturnType<typeof latest>, checked: Days[], limits: Limits): TransactionNeed {
  const { feed, kind } = record;
  if (kind === 'loan' || kind === 'other_asset') return { status: 'not_needed', why: 'Jarback keeps no transactions for loans and other assets.' };
  const done = settled(record, checks);
  if (done) return done;

  const fed = older(feed.transactions_as_of, feed.last_transaction_sync);
  const feedDay = fed && onDay(fed);
  if (feed.updates_transactions && feedDay && feedDay >= shiftDay(limits.today, -limits.feed_days)) {
    return { status: 'current', why: `The bank feed had transactions as of ${feedDay}.` };
  }
  // What a feed brought in is complete up to the day before it last heard from the bank, even if it has stopped since.
  const known = feedDay ? [...checked, { from: '0001-01-01', to: shiftDay(feedDay, -1) }] : checked;
  const missed = uncheckedDays(known, limits.today, shiftDay(limits.today, -1));
  if (!missed.length) return { status: 'current', why: `Checked through ${shiftDay(limits.today, -1)}.` };
  const through = known.map((range) => range.to).sort().at(-1);
  const days = { unchecked_days: missed, check_days: { from: shiftDay(missed[0].from, -LATE), to: missed.at(-1)!.to } };
  if (feed.updates_transactions && !feedDay && feed.state === 'connected' && feed.last_transaction_sync && onDay(feed.last_transaction_sync) >= shiftDay(limits.today, -limits.feed_days)) {
    return { status: 'unknown', why: 'The bank feed works, but doesn’t say how recent its transactions are.', ...days };
  }
  const why = !through ? 'Never checked at the bank.'
    : through < shiftDay(limits.today, -LOOK_BACK) ? `Last checked through ${through}. Only the last ${LOOK_BACK} days are listed.`
    : missed[0].from <= through ? 'Some earlier days were missed.'
    : feedDay && !checked.length ? `The bank feed last had transactions as of ${feedDay}.` : `Checked through ${through}.`;
  return { status: 'due', why, ...days };
}

const asksFor = (need: TopicNeed) => need.status === 'due' || need.status === 'unknown';
const STATUSES = ['check_both', 'check_balance', 'check_transactions', 'current', 'skipped', 'not_needed'] as const;

export function accountNeeds(record: AccountRecord, checks: AccountCheck[], checked: Days[], limits: Limits) {
  const { feed } = record;
  const [balance, transactions] = [latest(checks, record, 'balance'), latest(checks, record, 'transactions')];
  const need = { balance: balanceNeed(record, balance, limits), transactions: transactionNeed(record, transactions, checked, limits) };
  const both = [need.balance, need.transactions];
  const status: (typeof STATUSES)[number] = both.every(asksFor) ? 'check_both'
    : asksFor(need.balance) ? 'check_balance'
    : asksFor(need.transactions) ? 'check_transactions'
    : both.some((one) => one.status === 'current') ? 'current'
    : both.some((one) => one.status === 'skipped') ? 'skipped' : 'not_needed';
  const failed = [balance.problem, transactions.problem].filter((one) => one !== undefined);
  const problems = [
    ...(feed.state === 'needs_sign_in' || feed.state === 'retrying' ? [{ from: 'bank_feed', problem: feed.state === 'retrying' ? 'retrying' : 'sign_in_needed', code: feed.problem }] : []),
    ...failed.map((one) => ({ from: 'last_check', topic: one.topic, problem: one.problem, when: seenText(one), ...(one.note ? { note: one.note } : {}) })),
  ];
  return {
    kind: record.kind,
    id: record.id,
    name: record.name,
    status,
    balance: { ...need.balance, amount: record.balance, as_of: record.as_of, source: record.source, last_checked: seenText(balance.verified) },
    transactions: {
      ...need.transactions,
      last_checked: seenText(transactions.verified),
      ...(transactions.verified
        ? {
            last_result: {
              from: transactions.verified.covers_from, to: transactions.verified.covers_to, added: transactions.verified.added,
              already_in_jarback: transactions.verified.duplicates, pending_not_added: transactions.verified.pending,
            },
          }
        : {}),
    },
    bank_feed: feed.state,
    ...(problems.length ? { problems } : {}),
  };
}

export async function readAccountsToCheck(reader: BudgetReader, input: z.infer<typeof accountsToCheck>) {
  const [balances, feeds, checks, days] = await Promise.all([
    loadBalances(reader),
    loadFeeds(reader),
    loadLatestChecks(reader),
    rowsOf<{ kind: AccountKind; record_id: number; covers_from: string; covers_to: string }>(reader.db.rpc('checked_days', { p_budget: reader.budgetId }, { get: true })),
  ]);
  const limits: Limits = { today: input.today ?? dayOf(), balance_days: input.balance_days ?? 0, loan_and_asset_days: input.loan_and_asset_days ?? 7, feed_days: input.feed_days ?? 2 };
  const accounts = describeAccounts(balances, feeds, checks)
    .map((record) => {
      const checked = days.filter((one) => one.kind === record.kind && one.record_id === record.id).map((one) => ({ from: one.covers_from, to: one.covers_to }));
      return accountNeeds(record, checks, checked, limits);
    })
    .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status));
  const due = accounts.filter((one) => one.status.startsWith('check_'));
  const signIn = accounts.filter((one) => one.problems?.some(({ problem }) => problem === 'sign_in_needed'));
  const names = (some: typeof accounts) => some.map((one) => one.name).join(', ');
  return {
    summary: [
      due.length ? `${due.length} of ${plural(accounts.length, 'account')} need a check: ${names(due)}.` : 'Nothing needs a check.',
      signIn.length ? `The person may need to sign in for: ${names(signIn)}.` : '',
    ].filter(Boolean).join(' '),
    ...limits,
    to_check: due.length,
    accounts,
  };
}

const PROBLEMS = ['sign_in_needed', 'site_not_working', 'account_not_found', 'download_failed', 'other'] as const;
const PROBLEM_WORDS: Record<(typeof PROBLEMS)[number], string> = {
  sign_in_needed: 'the bank needs the person to sign in', site_not_working: 'the bank’s site wasn’t working', account_not_found: 'the bank didn’t show the account',
  download_failed: 'the download failed', other: 'something else went wrong',
};
/** Leaves out anything long enough to be an account number, a code or a cookie. Dates stay. */
export const withoutSecrets = (text: string) =>
  text.replace(/\S{25,}/g, '(removed)').replace(/\b\d{4}-\d{2}-\d{2}\b|\d(?:[ -]?\d){4,}/g, (found) => (/^\d{4}-\d{2}-\d{2}$/.test(found) ? found : '(removed)'));

export const checksToRecord = z.object({
  checks: z
    .array(
      z.object({
        kind: z.enum(ACCOUNT_KINDS).describe('Its kind in get_accounts.'),
        id: z.number().int().positive().optional().describe('Its id in get_accounts.'),
        name: z.string().trim().min(1).max(200).optional().describe('Its exact name. Send id, name or both.'),
        result: z
          .enum(['could_not_check', 'no_transactions', 'skip', 'resume'])
          .describe('could_not_check: you tried and it did not work. no_transactions: the bank showed the account, and nothing posted on these days. skip: the person said nobody needs to check this. resume: check it again after a skip.'),
        topic: z.enum(['balance', 'transactions', 'both']).optional().describe('What this is about. Both if left out. no_transactions is always about transactions.'),
        covers_from: day.optional().describe('For no_transactions: the first day the bank showed.'),
        covers_to: day.optional().describe('For no_transactions: the last complete day, usually yesterday.'),
        problem: z.enum(PROBLEMS).optional().describe('For could_not_check: what went wrong.'),
        note: z.string().trim().min(1).max(300).overwrite(withoutSecrets).optional().describe('A few plain words that help next time. Never a password, a code or an account number.'),
        observed_at: observedAt.optional().describe('When you looked, such as 2026-03-04T07:45:00-05:00. Now, if left out.'),
        source: z.enum(CHECK_SOURCES).optional().describe('Where you looked.'),
      })
    )
    .min(1)
    .max(50),
});
type Entry = z.infer<typeof checksToRecord>['checks'][number];

function entryDays(entry: Entry, name: string): { covers_from: string; covers_to: string } | null {
  const days = checkedDays(entry, entry.observed_at ?? new Date().toISOString());
  if (entry.result === 'no_transactions') return days ?? refuse(`Send covers_from and covers_to for "${name}", so Jarback knows which days had no transactions.`);
  if (days) refuse('Only no_transactions has covers_from and covers_to. Transactions you upload with import_transactions record their own days.');
  return null;
}

function topicsOf(entry: Entry, record: AccountRecord): Topic[] {
  const keepsTransactions = record.kind === 'bank_account' || record.kind === 'credit_card';
  if (!keepsTransactions && (entry.topic === 'transactions' || entry.result === 'no_transactions')) {
    refuse(`Jarback keeps no transactions for loans and other assets, so "${record.name}" has only a balance to check.`);
  }
  if (entry.result === 'no_transactions') return entry.topic === 'balance' ? refuse('no_transactions is about transactions. Use update_balances for a balance, even one that did not change.') : ['transactions'];
  if (entry.topic && entry.topic !== 'both') return [entry.topic];
  return keepsTransactions ? ['balance', 'transactions'] : ['balance'];
}

/** What came from the bank on days it is now said to have had nothing. */
async function fromBankOn({ db, budgetId }: BudgetReader, record: AccountRecord, from: string, to: string): Promise<number> {
  const { count, error } = await db
    .from('queued_imports')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', budgetId)
    .eq(record.kind === 'credit_card' ? 'target_credit_card_id' : 'target_account_id', record.id)
    .in('status', ['pending', 'reviewing', 'imported'])
    .or('hash.like.bank:%,hash.like.plaid:%')
    .gte('transaction_date', from)
    .lte('transaction_date', to);
  if (error) throw error;
  return count ?? 0;
}

/** What Jarback has on those days from anywhere. */
async function countOn({ db, budgetId }: BudgetReader, record: AccountRecord, from: string, to: string): Promise<number> {
  const column = record.kind === 'credit_card' ? 'credit_card_id' : 'account_id';
  const counts = await Promise.all([
    db.from('transactions').select('id', { count: 'exact', head: true }).eq('budget_account_id', budgetId).eq(column, record.id).gte('date', from).lte('date', to),
    db.from('queued_imports').select('id', { count: 'exact', head: true }).eq('account_id', budgetId).eq(`target_${column}`, record.id).in('status', ['pending', 'reviewing']).gte('transaction_date', from).lte('transaction_date', to),
  ]);
  return counts.reduce((sum, { count, error }) => {
    if (error) throw error;
    return sum + (count ?? 0);
  }, 0);
}

export async function recordAccountChecks(reader: BudgetReader, input: z.infer<typeof checksToRecord>) {
  const now = Date.now();
  const records = describeAccounts(await loadBalances(reader), [], []);
  const planned = await Promise.all(input.checks.map(async (entry) => {
    const found = findAccount(records, entry);
    if ('problem' in found) throw new ExternalApiValidationError(`${found.problem} Nothing was changed.`);
    const { record } = found;
    if (entry.observed_at && Date.parse(entry.observed_at) > now + AHEAD) refuse(`observed_at is in the future. It is ${new Date(now).toISOString()} now.`);
    if (entry.result === 'could_not_check' ? !entry.problem : entry.problem) refuse(entry.problem ? 'Only could_not_check has a problem.' : `Say what the problem was for "${record.name}".`);
    const topics = topicsOf(entry, record);
    const days = entryDays(entry, record.name);
    const shown = days ? await fromBankOn(reader, record, days.covers_from, days.covers_to) : 0;
    if (shown) {
      refuse(`Jarback has ${plural(shown, 'transaction')} from the bank for "${record.name}" from ${days!.covers_from} through ${days!.covers_to}. Check that you looked at the right account and days, then send what the bank shows with import_transactions. If the bank dates them a little earlier, start covers_from there.`);
    }
    return { entry, record, topics, days, here: days ? await countOn(reader, record, days.covers_from, days.covers_to) : 0 };
  }));

  await saveChanges(
    reader,
    [{
      do: 'checks',
      checks: planned.flatMap(({ entry, record, topics, days }) =>
        topics.map((topic) => ({
          kind: record.kind, record_id: record.id, topic,
          result: { could_not_check: 'failed', no_transactions: 'verified', skip: 'skip', resume: 'resume' }[entry.result],
          observed_at: entry.result === 'skip' || entry.result === 'resume' ? null : (entry.observed_at ?? new Date(now).toISOString()),
          ...(days ? { ...days, added: 0, duplicates: 0 } : {}),
          problem: entry.problem ?? null, note: entry.note ?? null, source: entry.source ?? null,
        }))),
    }],
    {}
  );

  const recorded = planned.map(({ entry, record, topics, days, here }) => {
    const what = topics.join(' and ');
    return {
      text: {
        could_not_check: `Couldn’t check ${what} for ${record.name}: ${PROBLEM_WORDS[entry.problem ?? 'other']}.`,
        no_transactions: `${record.name} had no transactions from ${days?.covers_from} through ${days?.covers_to}.`,
        skip: `Nobody needs to check ${what} for ${record.name}.`,
        resume: `${record.name} will be checked again (${what}).`,
      }[entry.result],
      row: {
        kind: record.kind, id: record.id, name: record.name, result: entry.result, topics,
        ...(here ? { please_check: `Jarback has ${plural(here, 'transaction')} for ${record.name} on those days. If the bank shows them too, send them with import_transactions.` } : {}),
      },
    };
  });
  return { summary: recorded.map(({ text }) => text).join(' '), saved: true, checks: recorded.map(({ row }) => row) };
}
