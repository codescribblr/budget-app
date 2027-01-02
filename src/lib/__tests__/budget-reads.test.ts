import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as snapshot } from '@/app/api/new/budget-snapshot/route';
import { GET as funding } from '@/app/api/monthly-funding/[month]/route';
import { GET as goalProgress } from '@/app/api/goals/[id]/progress/route';
import { GET as activity } from '@/app/api/categories/[id]/activity/route';
import { GET as audit } from '@/app/api/categories/[id]/audit/route';
import { GET as cardHistory } from '@/app/api/credit-cards/[id]/balance-history/route';
import { GET as yearToDate } from '@/app/api/categories/ytd-spending/route';
import { getGoalById } from '@/lib/supabase-queries';

const mocks = vi.hoisted(() => ({ client: vi.fn(), budget: vi.fn(), premium: vi.fn(), admin: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => ({}) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.client, createServiceRoleClient: mocks.admin }));
vi.mock('@/lib/account-context', () => ({
  getActiveAccountId: mocks.budget,
  getUserAccounts: async () => [{ accountId: 27 }],
}));
vi.mock('@/lib/subscription-utils', () => ({
  requirePremiumSubscription: mocks.premium,
  PremiumRequiredError: class extends Error {},
}));

function database(tables: Record<string, unknown[]>, fail?: { table: string; from: number }) {
  const reads: { table: string; filters: Record<string, unknown>; from: number }[] = [];
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let start = 0, end = 999, single = false;
    return {
      select(fields: string, options?: { count?: string; head?: boolean }) {
        if (options?.head) filters.head = { fields, count: options.count };
        return this;
      },
      limit() { return this; },
      maybeSingle() { single = true; return this; },
      eq(key: string, value: unknown) { filters[key] = value; return this; },
      in(key: string, values: unknown[]) { filters[key] = values; return this; },
      single() { single = true; return this; },
      range(first: number, last: number) { start = first; end = last; return this; },
      gte() { return this; },
      lte() { return this; },
      order() { return this; },
      then(resolve: (value: unknown) => void) {
        reads.push({ table, filters, from: start });
        const rows = (tables[table] ?? []).slice(start, end + 1);
        if (fail?.table === table && fail.from === start) {
          resolve({ data: null, error: { message: 'Unavailable' } });
        } else {
          resolve({ data: filters.head ? null : single ? rows[0] : rows, count: tables[table]?.length ?? 0, error: null });
        }
      },
    };
  };
  mocks.client.mockResolvedValue({ from, auth: { getUser: async () => ({ data: { user: { id: 'viewer', email: 'viewer@example.test' } } }) } });
  return reads;
}

const request = () => new NextRequest('https://example.test/api/new/budget-snapshot?month=2026-02&budgetId=27');
beforeEach(() => {
  vi.clearAllMocks();
  mocks.budget.mockResolvedValue(27);
});

describe('fresh budget reads', () => {
  it('uses a single copy of each balance and reads versions before the data on every refresh', async () => {
    const account = { id: 1, balance: 100, include_in_totals: true };
    const version = { resource: 'accounts', revision: 'a' };
    const reads = database({
      budget_resource_versions: [version],
      accounts: [account],
      categories: [
        { id: 7, is_archived: null, monthly_amount: 30, current_balance: 4 },
        { id: 8, is_archived: true, monthly_amount: 20, current_balance: 6 },
      ],
      category_monthly_funding: [
        { category_id: 7, target_amount: 40, funded_amount: 15 },
        { category_id: 7, target_amount: 30, funded_amount: 7 },
      ],
      income_streams: [{ annual_income: 12000, pay_frequency: 'monthly', tax_rate: 0.1 }],
      transactions: [{ transaction_type: 'expense', splits: [{ category_id: 7, amount: '8.14' }] }],
    });
    const response = await snapshot(request());
    expect(response.headers.get('cache-control')).toContain('no-store');
    const result = await response.json();
    expect(result.categories).toEqual([expect.objectContaining({ id: 7 })]);
    expect(result.summary).toMatchObject({ monthly_net_income: 900, current_savings: 90 });
    expect(result.funding.categories).toMatchObject([
      { categoryId: 7, targetAmount: 40, fundedAmount: 22, remainingToFund: 18 },
      { categoryId: 8, targetAmount: 20, fundedAmount: 0 },
    ]);
    expect(result.spending).toEqual({ 7: 8.14 });
    expect(result.resourceTokens).toEqual({ accounts: 'a' });
    expect(reads[0].table).toBe('budget_resource_versions');
    expect(reads).toHaveLength(8);
    expect(new Set(reads.map(row => row.table)).size).toBe(8);
    for (const { table, filters } of reads) {
      expect(filters[table === 'transactions' ? 'budget_account_id' : 'account_id']).toBe(27);
    }
    account.balance = 115;
    version.revision = 'b';
    expect(await (await snapshot(request())).json()).toMatchObject({
      accounts: [{ balance: 115 }], resourceTokens: { accounts: 'b' }, summary: { current_savings: 105 },
    });
    expect(reads[8].table).toBe('budget_resource_versions');
  });

  it('refuses a different budget before reading any rows', async () => {
    mocks.budget.mockResolvedValue(28);
    const reads = database({});
    expect((await snapshot(request())).status).toBe(409);
    expect(reads).toHaveLength(0);
  });

  it('keeps legacy income and reads all contributions beyond the first page', async () => {
    const rows = Array.from({ length: 1002 }, () => ({ category_id: 7, funded_amount: 1, target_amount: null }));
    database({
      settings: [{ key: 'annual_salary', value: '60000' }],
      categories: [{ id: 7, monthly_amount: 1200, current_balance: 2 }],
      category_monthly_funding: rows,
    });
    const result = await (await snapshot(request())).json();
    expect(result.summary.monthly_net_income).toBe(5000);
    expect(result.funding.summary.totalFunded).toBe(1002);
    const standalone = await funding(request(), { params: Promise.resolve({ month: '2026-02-01' }) });
    expect(await standalone.json()).toEqual(result.funding);
  });

  it('fails the whole snapshot when a later page cannot be read', async () => {
    database({ categories: Array(1000).fill({ id: 7 }) }, { table: 'categories', from: 1000 });
    expect((await snapshot(request())).status).toBe(500);
  });

  it('includes late refunds and retains the YTD rule for untyped transactions', async () => {
    const purchase = { transaction_type: 'expense', splits: [{ category_id: 7, amount: 1 }] };
    const rows = [...Array(1000).fill(purchase), { ...purchase, transaction_type: 'income' },
      { ...purchase, transaction_type: null }];
    const reads = database({ transactions: rows });
    expect(await (await yearToDate()).json()).toEqual({ 7: 999 });
    expect(reads.map(row => [row.table, row.from])).toEqual([['transactions', 0], ['transactions', 1000]]);
  });
});

describe('goal progress', () => {
  it.each([
    ['reserve', 75, 1], ['retirement', 995, 1001], [null, 1070, 1002],
  ])('reads each page once for %s and matches the goal summary', async (purpose, expected, count) => {
    const purchase = { amount: 1, transactions: { date: '2026-01-05', transaction_type: 'expense' } };
    const refund = { amount: 5, transactions: [{ date: '2026-01-06', transaction_type: 'income' }] };
    const reads = database({
      goals: [{ id: 2, goal_type: 'envelope', purpose, target_amount: 1200, monthly_contribution: 20,
        linked_category_id: 7, linked_category: { current_balance: 75 } }],
      transaction_splits: [...Array(1000).fill(purchase), refund].map((row, i) =>
        ({ ...row, category_id: 7, transaction_id: i + 1 })),
    });
    const response = await goalProgress(request(), { params: Promise.resolve({ id: '2' }) });
    const result = await response.json();
    expect(mocks.premium).toHaveBeenCalledWith(27);
    expect(result.breakdown.total).toBe(expected);
    expect(result.goal.current_balance).toBe(expected);
    expect(result.goal.categorized_spending).toBe(995);
    expect(result.breakdown.items).toHaveLength(count);
    expect(reads.map(({ table, from }) => [table, from])).toEqual([
      ['goals', 0], ['transaction_splits', 0], ['transaction_splits', 1000],
    ]);
    for (const row of reads.slice(1)) {
      expect(row.filters).toMatchObject({ 'transactions.budget_account_id': 27, category_id: 7 });
    }
    expect((await getGoalById(2))?.current_balance).toBe(expected);
  });
});

describe('envelope activity and card balances', () => {
  const params = { params: Promise.resolve({ id: '7' }) };

  it('asks for an exact count of matching transactions without a row cap', async () => {
    const reads = database({
      transactions: Array(1034).fill({}),
      category_balance_audit: [{ metadata: { transaction_date: '2026-02-04' } }],
    });
    expect(await (await activity(request(), params)).json()).toEqual({
      lastTransactionDate: '2026-02-04', monthTransactionCount: 1034,
    });
    expect(reads.find(row => row.table === 'transactions')?.filters).toMatchObject({
      head: { fields: expect.stringContaining('transaction_splits!inner'), count: 'exact' },
      'transaction_splits.category_id': 7, budget_account_id: 27,
    });
  });

  it('uses the verified email, looks up other members once, and preserves audit order', async () => {
    database({
      categories: [{ id: 7, current_balance: 20 }],
      category_balance_audit: ['viewer', 'member', 'member', 'missing'].map((user_id, i) =>
        ({ id: i + 1, category_id: 7, user_id, transaction_id: 5 })),
      transactions: [{ id: 5, date: '2026-02-03' }],
    });
    const getUserById = vi.fn(async (id: string) => ({
      data: { user: id === 'member' ? { email: 'member@example.test' } : null }, error: null,
    }));
    mocks.admin.mockReturnValue({ auth: { admin: { getUserById } } });
    const result = await (await audit(request(), params)).json();
    expect(getUserById.mock.calls).toEqual([['member'], ['missing']]);
    expect(result.records).toMatchObject([
      { id: 1, user_email: 'viewer@example.test', transaction_date: '2026-02-03' },
      { id: 2, user_email: 'member@example.test' },
      { id: 3, user_email: 'member@example.test' },
      { id: 4, user_email: null },
    ]);
  });

  it('fails instead of computing balances against zero when the credit limit is unavailable', async () => {
    database({ credit_card_balance_audit: [{ new_available_credit: 525 }] }, { table: 'credit_cards', from: 0 });
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await cardHistory(request(), params)).status).toBe(500);
    } finally {
      logger.mockRestore();
    }
  });

  it('scopes both history reads to the same budget and card', async () => {
    const reads = database({
      credit_cards: [{ credit_limit: 800 }],
      credit_card_balance_audit: [{ new_available_credit: 525 }],
    });
    expect(await (await cardHistory(request(), params)).json()).toEqual([
      { new_balance: 275, new_available_credit: 525 },
    ]);
    expect(reads.map(row => row.filters)).toEqual([
      { id: 7, account_id: 27 }, { credit_card_id: 7, budget_account_id: 27 },
    ]);
  });
});
