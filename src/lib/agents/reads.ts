import type { SupabaseClient } from '@supabase/supabase-js';
import { calculateBudgetTotals } from '@/lib/budget-totals';
import { comparisonPeriod, summarizeBudgetReview, type ReportCategory } from '@/lib/budget-review';
import { loadBudgetReviewRows } from '@/lib/budget-review-data';
import { getCreditCardBalanceOwed } from '@/lib/credit-card-balance';
import { computeNetWorthBreakdown } from '@/lib/net-worth';
import { fetchAllPages } from '@/lib/supabase/fetch-all-pages';
import { getAllGoals, getAllIncomeStreams, getDashboardSummary } from '@/lib/supabase-queries';
import { calculateStreamMonthlyNet, getPaychecksPerMonth } from '@/lib/income-calculations';
import { oldFrequency } from '@/lib/recurring-charges/old-api';
import { chargesOf } from '@/lib/recurring-charges/store';
import { toMonthlyEquivalent } from '@/lib/recurring-transactions/monthly-equivalent';
import { cents } from '@/lib/new-look';
import { describeAccounts, loadFeeds, loadLatestChecks, type AccountRecord } from './account-status';
import {
  findByName,
  NO_ENVELOPE,
  searchTransactions,
  subtract,
  summarizeSpending,
  type GroupBy,
  type MoneySource,
} from './spending';

/**
 * One budget, read with the server's client, which can see every budget. Every
 * query must filter by `budgetId`, and so must each linked record it selects.
 */
export interface BudgetReader {
  db: SupabaseClient;
  budgetId: number;
}

const money = (value: unknown) => cents(Number(value) || 0) / 100;
const optionalMoney = (value: unknown) => (value == null ? null : money(value));
const monthStart = (date: string) => `${date.slice(0, 7)}-01`;

async function rowsOf(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<any[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data as any[]) ?? [];
}

export async function loadBalances({ db, budgetId }: BudgetReader) {
  const [accounts, cards, loans, assets] = await Promise.all([
    rowsOf(db.from('accounts').select('id,revision,updated_at,name,account_type,balance,include_in_totals').eq('account_id', budgetId).order('sort_order')),
    rowsOf(db.from('credit_cards').select('id,revision,updated_at,name,credit_limit,available_credit,current_balance,statement_balance,statement_balance_as_of,include_in_totals').eq('account_id', budgetId).order('sort_order')),
    rowsOf(db.from('loans').select('id,revision,updated_at,name,balance,interest_rate,minimum_payment,payment_due_date,institution,include_in_net_worth').eq('account_id', budgetId).order('sort_order')),
    rowsOf(db.from('non_cash_assets').select('id,revision,updated_at,name,asset_type,current_value,estimated_return_percentage,is_liquid,rentcast_enabled').eq('account_id', budgetId).order('sort_order')),
  ]);
  const breakdown = computeNetWorthBreakdown(accounts, cards, loans, assets);
  return {
    accounts, cards, loans, assets,
    netWorth: {
      total: money(breakdown.netWorth),
      cash: money(breakdown.totalAccounts),
      other_assets: money(breakdown.totalAssets),
      credit_cards_owed: money(breakdown.totalCreditCards),
      loans_owed: money(breakdown.totalLoans),
    },
  };
}

async function loadSources({ db, budgetId }: BudgetReader): Promise<MoneySource[]> {
  const [accounts, cards] = await Promise.all([
    rowsOf(db.from('accounts').select('id,name').eq('account_id', budgetId).order('sort_order')),
    rowsOf(db.from('credit_cards').select('id,name').eq('account_id', budgetId).order('sort_order')),
  ]);
  return [
    ...accounts.map((row) => ({ id: row.id, name: row.name, kind: 'account' as const })),
    ...cards.map((row) => ({ id: row.id, name: row.name, kind: 'credit card' as const })),
  ];
}

const liveFirst = (categories: ReportCategory[]) =>
  [...categories].sort((a, b) => Number(!!a.is_archived) - Number(!!b.is_archived));

export async function readOverview(reader: BudgetReader, today: string) {
  const { db, budgetId } = reader;
  const period = { start: monthStart(today), end: today };
  const comparison = comparisonPeriod(period)!;
  const [budget, summary, balances, review, latest, waiting] = await Promise.all([
    rowsOf(db.from('budget_accounts').select('name').eq('id', budgetId)),
    getDashboardSummary(),
    loadBalances(reader),
    loadBudgetReviewRows(db, budgetId, comparison.start, today),
    rowsOf(db.from('transactions').select('date').eq('budget_account_id', budgetId).lte('date', today).order('date', { ascending: false }).limit(1)),
    db.from('queued_imports').select('id', { count: 'exact', head: true }).eq('account_id', budgetId).in('status', ['pending', 'reviewing']),
  ]);
  if (waiting.error) throw waiting.error;
  const totals = summarizeBudgetReview(review.transactions, review.categories as ReportCategory[], period, comparison, []).totals;
  const low = (review.categories as ReportCategory[]).filter((c) => !c.is_system && !c.is_archived && Number(c.current_balance) < 0);
  return {
    budget: budget[0]?.name,
    as_of: today,
    data_freshness: {
      latest_transaction_date: latest[0]?.date ?? null,
      transactions_waiting_for_review: waiting.count ?? 0,
    },
    available_to_save: money(summary.current_savings),
    cash_in_accounts: money(summary.total_monies),
    held_in_envelopes: money(summary.total_envelopes),
    credit_cards_owed: money(summary.total_credit_card_balances),
    pending_checks: money(summary.total_pending_checks),
    income_buffer: money(summary.buffer_balance),
    planned_monthly_spending: money(summary.total_monthly_budget),
    expected_monthly_take_home: money(summary.monthly_net_income),
    this_month: {
      period,
      spent: totals.expenses,
      money_in: totals.incoming,
      transactions: totals.count,
      spent_same_days_last_month: totals.previousExpenses,
    },
    overdrawn_envelopes: low.map((c) => ({ envelope: c.name, balance: money(c.current_balance) })),
    net_worth: balances.netWorth,
  };
}

/** What names an account, and how fresh its balance is. */
const identity = ({ kind, id, name, as_of, source }: AccountRecord) => ({ kind, id, name, balance_as_of: as_of, balance_source: source });

export async function readAccounts(reader: BudgetReader) {
  const [balances, feeds, checks] = await Promise.all([loadBalances(reader), loadFeeds(reader), loadLatestChecks(reader)]);
  const records = describeAccounts(balances, feeds, checks);
  const of = (kind: AccountRecord['kind']) => records.filter((record) => record.kind === kind);
  return {
    cash_accounts: of('bank_account').map((record) => ({
      ...identity(record),
      type: record.row.account_type,
      balance: record.balance,
      counted_in_totals: record.row.include_in_totals === true,
      bank_feed: record.feed,
    })),
    credit_cards: of('credit_card').map((record) => ({
      ...identity(record),
      owed: money(getCreditCardBalanceOwed(record.row)),
      available_credit: money(record.row.available_credit),
      credit_limit: money(record.row.credit_limit),
      statement_balance: optionalMoney(record.row.statement_balance),
      statement_date: record.row.statement_balance_as_of,
      counted_in_totals: record.row.include_in_totals === true,
      bank_feed: record.feed,
    })),
    loans: of('loan').map((record) => ({
      ...identity(record),
      lender: record.row.institution,
      owed: record.balance,
      interest_rate_percent: record.row.interest_rate == null ? null : Number(record.row.interest_rate),
      minimum_payment: optionalMoney(record.row.minimum_payment),
      payment_day_of_month: record.row.payment_due_date,
      counted_in_net_worth: record.row.include_in_net_worth === true,
    })),
    other_assets: of('other_asset').map((record) => ({
      ...identity(record),
      type: record.row.asset_type,
      value: record.balance,
      expected_yearly_return_percent: record.row.estimated_return_percentage == null ? null : Number(record.row.estimated_return_percentage),
      easily_turned_into_cash: record.row.is_liquid === true,
      value_updates_itself: record.row.rentcast_enabled === true,
    })),
    net_worth: balances.netWorth,
  };
}

export async function readEnvelopes({ db, budgetId }: BudgetReader, month: string, includeArchived: boolean) {
  const [year, monthNumber] = month.split('-').map(Number);
  const period = { start: `${month}-01`, end: new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10) };
  const [{ categories, transactions }, fundings] = await Promise.all([
    loadBudgetReviewRows(db, budgetId, period.start, period.end),
    rowsOf(db.from('category_monthly_funding').select('category_id,funded_amount').eq('account_id', budgetId).eq('month', period.start)),
  ]);
  const funded = new Map<number, number>();
  for (const row of fundings) funded.set(row.category_id, (funded.get(row.category_id) ?? 0) + cents(Number(row.funded_amount)));
  const spent = new Map(
    summarizeBudgetReview(transactions, categories as ReportCategory[], period, null, [], true).categories.map((item) => [item.id, item])
  );
  const envelopes = (categories as ReportCategory[]).filter((c) => (!c.is_system || c.is_buffer) && (includeArchived || !c.is_archived));
  const totals = calculateBudgetTotals({
    accounts: [], creditCards: [], pendingChecks: [],
    categories: envelopes as Parameters<typeof calculateBudgetTotals>[0]['categories'],
  });
  return {
    month,
    held_in_envelopes: money(totals.total_envelopes),
    planned_monthly_spending: money(totals.total_monthly_budget),
    envelopes: envelopes.map((c) => {
      const used = spent.get(c.id);
      const net = used ? subtract(used.expenses, used.incoming) : 0;
      return {
        name: c.name,
        balance: money(c.current_balance),
        monthly_budget: money(c.monthly_amount),
        spent_this_month: net,
        budget_left_this_month: subtract(money(c.monthly_amount), net),
        funded_this_month: (funded.get(c.id) ?? 0) / 100,
        ...(c.is_buffer ? { income_buffer: true } : {}),
        ...(c.is_goal ? { goal: true } : {}),
        ...(c.is_archived ? { archived: true } : {}),
        ...(c.category_type && c.category_type !== 'monthly_expense' ? { type: c.category_type } : {}),
      };
    }),
  };
}

export async function readSpending(
  reader: BudgetReader,
  input: {
    period: { start: string; end: string };
    groupBy: GroupBy;
    envelope?: string;
    text?: string;
    account?: string;
    compare: boolean;
    limit: number;
  }
) {
  const from = (input.compare && comparisonPeriod(input.period)?.start) || input.period.start;
  const [{ categories, transactions }, sources] = await Promise.all([
    loadBudgetReviewRows(reader.db, reader.budgetId, from, input.period.end),
    loadSources(reader),
  ]);
  return summarizeSpending(transactions, categories as ReportCategory[], sources, {
    ...input,
    envelope: input.envelope ? findByName(liveFirst(categories as ReportCategory[]), input.envelope, 'envelope') : undefined,
    source: input.account ? findByName(sources, input.account, 'account') : undefined,
  });
}

export async function readTransactions(
  reader: BudgetReader,
  input: {
    start: string | null;
    end: string | null;
    text?: string;
    envelope?: string;
    account?: string;
    type?: 'expense' | 'income';
    minAmount?: number;
    maxAmount?: number;
    sort: 'newest' | 'oldest' | 'largest';
    limit: number;
    offset: number;
  }
) {
  const [{ categories, transactions }, sources] = await Promise.all([
    loadBudgetReviewRows(reader.db, reader.budgetId, input.start, input.end),
    loadSources(reader),
  ]);
  const unassigned = input.envelope?.trim().toLowerCase() === NO_ENVELOPE.toLowerCase();
  return searchTransactions(transactions, categories as ReportCategory[], sources, {
    ...input,
    envelope: unassigned
      ? NO_ENVELOPE
      : input.envelope
        ? findByName(liveFirst(categories as ReportCategory[]), input.envelope, 'envelope')
        : undefined,
    source: input.account ? findByName(sources, input.account, 'account') : undefined,
  });
}

/** Daily for a short span; the last snapshot of each month for a long one. */
export async function readNetWorthHistory({ db, budgetId }: BudgetReader, start: string | null, end: string) {
  const rows = await fetchAllPages(async (from, to) => {
    let query = db
      .from('net_worth_snapshots')
      .select('snapshot_date,net_worth,total_accounts,total_assets,total_credit_cards,total_loans')
      .eq('budget_account_id', budgetId)
      .lte('snapshot_date', end);
    if (start) query = query.gte('snapshot_date', start);
    return rowsOf(query.order('snapshot_date', { ascending: true }).range(from, to));
  });
  const monthly = rows.length > 62;
  const kept = monthly
    ? rows.filter((row, index) => row.snapshot_date.slice(0, 7) !== rows[index + 1]?.snapshot_date.slice(0, 7))
    : rows;
  const first = rows[0];
  const last = rows.at(-1);
  return {
    shown: monthly ? 'last snapshot of each month' : 'every snapshot',
    change: first ? { from: first.snapshot_date, to: last.snapshot_date, amount: subtract(Number(last.net_worth), Number(first.net_worth)) } : null,
    snapshots: kept.map((row) => ({
      date: row.snapshot_date,
      net_worth: money(row.net_worth),
      cash: money(row.total_accounts),
      other_assets: money(row.total_assets),
      credit_cards_owed: money(row.total_credit_cards),
      loans_owed: money(row.total_loans),
    })),
  };
}

export async function readRecurring(reader: BudgetReader, today: string) {
  const items = (await readSubscriptionsAndIncome(reader, today)) ?? (await readOldRecurring(reader));
  const total = (type: string) => items.reduce((sum, item) => sum + (item.type === type ? cents(item.monthly_average ?? 0) : 0), 0) / 100;
  return { monthly_average_out: total('expense'), monthly_average_in: total('income'), recurring: items };
}

/** Null when the budget still uses the old recurring transactions. */
async function readSubscriptionsAndIncome({ db, budgetId }: BudgetReader, today: string) {
  const charges = await chargesOf(db, budgetId, today, { save: false });
  if (!charges) return null;
  const income = (await getAllIncomeStreams()).filter((stream) => stream.include_in_budget);
  return [
    ...charges
      .filter((charge) => charge.status === 'active' && charge.choice !== 'hide')
      .sort((a, b) => (a.nextDate ?? '9').localeCompare(b.nextDate ?? '9'))
      .map((charge) => {
        const { frequency, interval } = oldFrequency[charge.rhythm];
        const amount = charge.expectedCents / 100;
        return {
          name: charge.name,
          type: 'expense' as const,
          kind: charge.kind,
          amount,
          amount_varies: charge.price === 'varies',
          repeats: charge.rhythm.replaceAll('-', ' '),
          monthly_average: money(toMonthlyEquivalent(amount, frequency, interval)),
          last_date: charge.purchases[charge.purchases.length - 1].date,
          next_date: charge.nextDate,
          envelope: charge.envelope,
          account: charge.paidFrom,
          confirmed_by_owner: charge.choice === 'keep',
        };
      }),
    // Paychecks come from the Income page. It has no pay dates.
    ...income.map((stream) => {
      const monthly = calculateStreamMonthlyNet(stream);
      return {
        name: stream.name,
        type: 'income' as const,
        amount: money(monthly / getPaychecksPerMonth(stream.pay_frequency, stream.include_extra_paychecks)),
        amount_varies: false,
        repeats: stream.pay_frequency,
        monthly_average: money(monthly),
        last_date: null,
        next_date: null,
        envelope: null,
        account: null,
        confirmed_by_owner: true,
      };
    }),
  ];
}

async function readOldRecurring({ db, budgetId }: BudgetReader) {
  const rows = await rowsOf(
    db
      .from('recurring_transactions')
      .select('merchant_name,transaction_type,frequency,interval,expected_amount,is_amount_variable,is_confirmed,last_occurrence_date,next_expected_date,categories(name),accounts(name),credit_cards(name)')
      .eq('budget_account_id', budgetId)
      .eq('categories.account_id', budgetId)
      .eq('accounts.account_id', budgetId)
      .eq('credit_cards.account_id', budgetId)
      .eq('is_active', true)
      .order('next_expected_date', { ascending: true })
  );
  return rows.map((row) => {
    const amount = row.expected_amount == null ? null : Math.abs(money(row.expected_amount));
    return {
      name: row.merchant_name,
      type: row.transaction_type as 'income' | 'expense',
      amount,
      amount_varies: row.is_amount_variable === true,
      repeats: row.interval > 1 ? `${row.frequency}, every ${row.interval}` : row.frequency,
      monthly_average: amount == null ? null : money(toMonthlyEquivalent(amount, row.frequency, row.interval)),
      last_date: row.last_occurrence_date,
      next_date: row.next_expected_date,
      envelope: row.categories?.name ?? null,
      account: row.accounts?.name ?? row.credit_cards?.name ?? null,
      confirmed_by_owner: row.is_confirmed === true,
    };
  });
}

export async function readGoals() {
  const goals = await getAllGoals({ readOnly: true });
  return {
    goals: goals.map((goal) => {
      const debt = goal.goal_type === 'debt-paydown';
      return {
        name: goal.name,
        type: goal.goal_type,
        status: goal.status,
        ...(debt
          ? { starting_debt: money(goal.target_amount), still_owed: money(goal.current_balance) }
          : { target: money(goal.target_amount), saved: money(goal.current_balance), remaining: money(goal.remaining_amount) }),
        progress_percent: goal.progress_percentage == null ? null : Math.round(goal.progress_percentage * 10) / 10,
        monthly_contribution: money(goal.monthly_contribution),
        target_date: goal.target_date,
        needed_each_month: optionalMoney(goal.required_monthly_contribution),
        projected_finish: goal.projected_completion_date ?? null,
        on_track: goal.is_on_track ?? null,
      };
    }),
  };
}
