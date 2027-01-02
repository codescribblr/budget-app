import { expect, it, vi } from 'vitest';
import { getMerchantGroupsWithStats } from '../db/merchant-groups';
import { getTagsWithStats } from '../db/tags';

const tables: Record<string, object[]> = {};
vi.mock('../account-context', () => ({ getActiveAccountId: async () => 5 }));
vi.mock('../supabase-queries', () => ({
  getAuthenticatedUser: async () => ({
    user: { id: 'owner' },
    supabase: {
      from(table: string) {
        let start = 0, end = 999;
        return {
          select() { return this; }, order() { return this; }, eq() { return this; },
          range(a: number, b: number) { start = a; end = b; return this; },
          then(resolve: (r: unknown) => void) { resolve({ data: tables[table].slice(start, end + 1), error: null }); },
        };
      },
    },
  }),
}));

it('counts a matching description once per group, including refunds and later pages', async () => {
  tables.merchant_groups = [{ id: 1 }, { id: 2 }, { id: 3 }];
  tables.merchant_mappings = [
    { merchant_group_id: 1, pattern: 'Same', is_automatic: true },
    { merchant_group_id: 1, pattern: 'Same', is_automatic: false },
    { merchant_group_id: 2, pattern: 'Same', is_automatic: true },
  ];
  tables.transactions = [
    ...Array.from({ length: 1000 }, () => ({ description: 'Same', total_amount: 2 })),
    { description: 'Same', total_amount: 5, transaction_type: 'income' },
  ];
  expect(await getMerchantGroupsWithStats()).toMatchObject([
    { transaction_count: 1001, total_amount: 1995, unique_patterns: 1, has_manual_mappings: true },
    { transaction_count: 1001, total_amount: 1995, unique_patterns: 1, has_manual_mappings: false },
    { transaction_count: 0, total_amount: 0, unique_patterns: 0, has_manual_mappings: false },
  ]);
});

it('counts overlapping tags, split tags and refunds without double counting the overall amount', async () => {
  tables.tags = [{ id: 1 }, { id: 2 }, { id: 3 }];
  tables.transactions = [
    { date: '2026-03-03', total_amount: 30, transaction_splits: [{ id: 22, amount: 10 }, { id: 23, amount: 20 }],
      transaction_tags: [{ tag_id: 1, split_id: 22 }, { tag_id: 1, split_id: 23 }, { tag_id: 2, split_id: 23 }] },
    { date: '2026-02-10', total_amount: 2.35, transaction_type: 'income', transaction_splits: [],
      transaction_tags: [{ tag_id: 1, split_id: null }] },
  ];
  expect(await getTagsWithStats()).toEqual({
    tags: [
      { id: 1, transaction_count: 2, total_amount: 27.65, last_used: '2026-03-03' },
      { id: 2, transaction_count: 1, total_amount: 20, last_used: '2026-03-03' },
      { id: 3, transaction_count: 0, total_amount: 0, last_used: null },
    ],
    total_unique_transactions: 2, total_unique_amount: 27.65,
  });
});
