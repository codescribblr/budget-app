import { cents } from '@/lib/new-look';
import type { Mapping } from '@/lib/plaid/provider';
import type { BudgetReader } from './reads';

/** Which list in get_accounts a record is on. With its id, this names it for good, even after a rename. */
export const ACCOUNT_KINDS = ['bank_account', 'credit_card', 'loan', 'other_asset'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];
/** Where an agent saw a balance or a list of transactions. */
export const CHECK_SOURCES = ['bank_website', 'bank_file', 'bank_email', 'person', 'other'] as const;

/** One row of account_checks (migration 187). */
export interface AccountCheck {
  id: number;
  kind: AccountKind;
  record_id: number;
  topic: 'balance' | 'transactions';
  result: 'verified' | 'failed' | 'skip' | 'resume';
  observed_at: string | null;
  balance: number | null;
  covers_from: string | null;
  covers_to: string | null;
  added: number | null;
  duplicates: number | null;
  pending: number | null;
  source: string | null;
  problem: string | null;
  note: string | null;
  checked_at: string;
}

/**
 * How a bank feed is doing for one account. "not_connected" was never linked or was
 * unlinked from this account, "disconnected" was turned off, "needs_sign_in" waits
 * for the owner, and "retrying" is expected to fix itself.
 */
export type FeedState = 'connected' | 'retrying' | 'needs_sign_in' | 'paused' | 'disconnected' | 'not_connected' | 'unknown';
export interface BankFeed {
  state: FeedState;
  bank: string | null;
  account_ending: string | null;
  updates_balance: boolean;
  updates_transactions: boolean;
  /** When the bank last gave the feed this balance. Null means nobody can say. */
  balance_as_of: string | null;
  /** The last time Jarback got transactions from the feed, and how recent the bank's own list was. */
  last_transaction_sync: string | null;
  transactions_as_of: string | null;
  problem: string | null;
}

interface FeedRow {
  institution: string;
  lifecycle: string | null;
  status: string;
  error_code: string | null;
  last_success: string | null;
  mappings: Mapping[] | null;
}

const NO_FEED: BankFeed = {
  state: 'not_connected', bank: null, account_ending: null, updates_balance: false, updates_transactions: false,
  balance_as_of: null, last_transaction_sync: null, transactions_as_of: null, problem: null,
};

function feedState({ lifecycle, status }: FeedRow): FeedState {
  if (lifecycle === 'paused') return 'paused';
  if (lifecycle === 'disconnecting' || lifecycle === 'disconnected') return 'disconnected';
  if (status === 'reconnect') return 'needs_sign_in';
  if (status === 'retry') return 'retrying';
  // "mapping" means another account at this bank isn't matched yet. This one still updates.
  return status === 'connected' || status === 'mapping' ? 'connected' : 'unknown';
}
const RUNNING: FeedState[] = ['connected', 'retrying', 'needs_sign_in'];

/** The feed for one account. When it was linked twice, the one still running wins. */
export function feedFor(rows: FeedRow[], kind: AccountKind, id: number): { feed: BankFeed; amount: number | null } {
  const matches = rows.flatMap((row) => {
    const mapping = (row.mappings ?? []).find((one) => one.target === id && (one.kind === 'credit_card') === (kind === 'credit_card'));
    return mapping ? [{ row, mapping, state: feedState(row) }] : [];
  });
  if (!matches.length || (kind !== 'bank_account' && kind !== 'credit_card')) return { feed: NO_FEED, amount: null };
  const { row, mapping, state } = matches.find((match) => RUNNING.includes(match.state)) ?? matches[0];
  const running = RUNNING.includes(state);
  return {
    amount: mapping.balanceSnapshot?.amount ?? null,
    feed: {
      state,
      bank: row.institution,
      account_ending: mapping.mask,
      updates_balance: running && !mapping.holdBalance,
      updates_transactions: running,
      balance_as_of: time(mapping.balanceSnapshot?.asOf),
      last_transaction_sync: time(row.last_success),
      transactions_as_of: time(mapping.transactionsAsOf),
      problem: row.error_code,
    },
  };
}

// The app does not store a time zone and serves US budgets. An agent that knows
// the person's date can send it.
const TIME_ZONE = 'America/New_York';
/** The day it is at a moment, or right now, written as YYYY-MM-DD. */
export const dayOf = (moment = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(moment);
export const shiftDay = (day: string, days: number) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

/** One way to write a time, however it was stored. */
const time = (value: string | null | undefined) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);
const later = (a: string | null, b: string | null) => (!a || (b && Date.parse(b) > Date.parse(a)) ? b : a);

/**
 * When a saved balance was last known to be right, and who said so. A check counts until
 * something else changes the balance, so a new name doesn't make an old balance look new.
 * A feed counts when it shows the same amount.
 */
export function balanceAge(
  record: { updated_at: string | null; balance: number },
  check: AccountCheck | undefined,
  feed: BankFeed,
  feedAmount: number | null
): { as_of: string | null; source: string | null } {
  const same = check?.balance != null && cents(Number(check.balance)) === cents(record.balance);
  const checked = check?.observed_at && (same || !record.updated_at || Date.parse(check.checked_at) >= Date.parse(record.updated_at)) ? check : undefined;
  const own = time(checked ? checked.observed_at : record.updated_at);
  const fed = feed.updates_balance && feedAmount !== null && cents(feedAmount) === cents(record.balance);
  if (fed && later(own, feed.balance_as_of) !== own) return { as_of: feed.balance_as_of, source: 'bank_feed' };
  return { as_of: own, source: checked ? checked.source : fed ? 'bank_feed' : null };
}

export interface AccountRecord {
  kind: AccountKind;
  id: number;
  name: string;
  revision: string;
  balance: number;
  as_of: string | null;
  source: string | null;
  feed: BankFeed;
  /** Whether the feed last showed this same balance. Null when it showed none. */
  feed_agrees: boolean | null;
  /** The database row it came from. */
  row: Record<string, any>;
}

interface Balances { accounts: any[]; cards: any[]; loans: any[]; assets: any[] }

export async function loadFeeds({ db, budgetId }: BudgetReader): Promise<FeedRow[]> {
  const { data, error } = await db.from('plaid_items').select('institution,lifecycle,status,error_code,last_success,mappings').eq('account_id', budgetId);
  if (error) throw error;
  return data as FeedRow[];
}

export async function loadLatestChecks({ db, budgetId }: BudgetReader): Promise<AccountCheck[]> {
  const { data, error } = await db.rpc('latest_account_checks', { p_budget: budgetId }, { get: true });
  if (error) throw error;
  return data as AccountCheck[];
}

/** Every account, card, loan and asset, with how its bank feed and its last check are doing. */
export function describeAccounts({ accounts, cards, loans, assets }: Balances, feeds: FeedRow[], checks: AccountCheck[]): AccountRecord[] {
  const make = (kind: AccountKind, balance: (row: any) => unknown) => (row: any): AccountRecord => {
    const { feed, amount: feedAmount } = feedFor(feeds, kind, row.id);
    const amount = cents(Number(balance(row)) || 0) / 100;
    const check = checks.find((one) => one.kind === kind && one.record_id === row.id && one.topic === 'balance' && one.result === 'verified');
    const { as_of, source } = balanceAge({ updated_at: row.updated_at ?? null, balance: amount }, check, feed, feedAmount);
    return { kind, id: row.id, name: row.name, revision: row.revision, balance: amount, as_of, source, feed, feed_agrees: feedAmount === null ? null : cents(feedAmount) === cents(amount), row };
  };
  return [
    ...accounts.map(make('bank_account', (row) => row.balance)),
    ...cards.map(make('credit_card', (row) => row.current_balance)),
    ...loans.map(make('loan', (row) => row.balance)),
    ...assets.map(make('other_asset', (row) => row.current_value)),
  ];
}
