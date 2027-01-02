import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { getTransactionsPaginated } from '../supabase-queries';

const db = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => ({}) }));
vi.mock('../account-context', () => ({ getActiveAccountId: async () => 27 }));
vi.mock('../supabase/server', () => ({
  createClient: async () => {
    const client = createClient('https://example.supabase.co', 'test', { global: { fetch: db.fetch } });
    return { auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) }, from: client.from.bind(client) };
  },
}));

it('counts and pages matches in one request without dropping other splits or tags', async () => {
  const row = {
    id: 1501, description: 'Store', total_amount: 40,
    transaction_splits: [
      { id: 1, category_id: 4, amount: 10, categories: { name: 'Food' } },
      { id: 2, category_id: 9, amount: 30, categories: { name: 'Books' } },
    ],
    category_filter: [{ category_id: 4 }],
    tag_filter_0: [{ tag_id: 3 }, { tag_id: 3 }],
    tag_filter_1: [{ tag_id: 5 }],
    transaction_tags: [
      { split_id: 1, tags: { id: 3 } },
      { split_id: 2, tags: { id: 5 } },
      { split_id: 2, tags: { id: 3 } },
      { split_id: null, tags: null },
      { split_id: null, tags: { id: 8 } },
    ],
  };
  db.fetch.mockResolvedValueOnce(Response.json([row], { headers: { 'Content-Range': '1500-1500/1501' } }));
  const page = await getTransactionsPaginated({
    categoryIds: [4, 6], tagIds: [3, 5], page: 31, pageSize: 50,
    searchQuery: ' Store ', accountIds: [1], creditCardIds: [2],
    startDate: '2026-04-01', endDate: '2026-04-30', merchantGroupIds: [15], transactionTypes: ['expense'],
  });
  expect(db.fetch).toHaveBeenCalledTimes(1);
  const [url, init] = db.fetch.mock.calls[0];
  const params = new URL(url).searchParams;
  expect(new Headers(init.headers).get('prefer')).toContain('count=exact');
  expect(params.get('select')).toContain('category_filter:transaction_splits!inner(category_id)');
  expect(params.get('select')).toContain('tag_filter_1:transaction_tags!inner(tag_id)');
  expect(params.getAll('date')).toEqual(['gte.2026-04-01', 'lte.2026-04-30']);
  expect(Object.fromEntries(params)).toMatchObject({
    merchant_group_id: 'in.(15)', transaction_type: 'in.(expense)',
    budget_account_id: 'eq.27', 'category_filter.category_id': 'in.(4,6)',
    'tag_filter_0.tag_id': 'eq.3', 'tag_filter_1.tag_id': 'eq.5',
    or: '(account_id.in.(1),credit_card_id.in.(2))', description: 'ilike.%Store%',
    order: 'date.desc,created_at.desc,id.desc', offset: '1500', limit: '50',
  });
  expect(Object.keys(page).sort()).toEqual(['page', 'pageSize', 'total', 'totalPages', 'transactions']);
  expect(Object.keys(page.transactions[0]).filter(key => key.includes('filter'))).toEqual([]);
  expect(page).toMatchObject({
    total: 1501, totalPages: 31,
    transactions: [{ id: 1501, tags: [{ id: 8 }], splits: [
      { category_id: 4, tags: [{ id: 3 }] }, { category_id: 9, tags: [{ id: 5 }, { id: 3 }] },
    ] }],
  });
});

it('propagates a failed filter query instead of loading unfiltered results', async () => {
  db.fetch.mockResolvedValueOnce(Response.json({ message: 'Unreadable tags' }, { status: 400 }));
  await expect(getTransactionsPaginated({ tagIds: [7] })).rejects.toMatchObject({ message: 'Unreadable tags' });
});


it('shows rows with no tags and keeps the exact count on an empty page', async () => {
  db.fetch
    .mockResolvedValueOnce(Response.json(
      [{ id: 1, description: 'Store', transaction_splits: null, transaction_tags: null }],
      { headers: { 'Content-Range': '0-0/1' } }
    ))
    .mockResolvedValueOnce(Response.json([], { headers: { 'Content-Range': '*/0' } }));
  expect(await getTransactionsPaginated()).toMatchObject({
    transactions: [{ id: 1, tags: [], splits: [] }], total: 1, totalPages: 1,
  });
  expect(await getTransactionsPaginated({ categoryIds: [6], tagIds: [3] })).toEqual({
    transactions: [], page: 1, pageSize: 50, total: 0, totalPages: 0,
  });
});
