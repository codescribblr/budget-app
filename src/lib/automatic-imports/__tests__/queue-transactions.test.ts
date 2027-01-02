import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import type { ParsedTransaction } from '../../import-types';
import { queueTransactions } from '../queue-manager';

vi.mock('../../supabase-queries', () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock('../../account-context', () => ({ getActiveAccountId: vi.fn() }));

const charge = (hash: string, date: string, amount: number, description = 'Station'): ParsedTransaction => ({
  hash, id: hash, date, amount, description, merchant: '', transaction_type: 'expense',
  originalData: '{}', splits: [], isDuplicate: false, status: 'pending',
});

function database(read: (params: URLSearchParams) => Response) {
  const reads: URLSearchParams[] = [];
  const inserts: string[] = [];
  const supabase = createClient('https://example.supabase.co', 'test', {
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (init?.method === 'POST') {
          for (const row of JSON.parse(String(init.body))) inserts.push(row.hash);
          return Response.json(null);
        }
        if (url.pathname.endsWith('/transactions')) {
          reads.push(url.searchParams);
          return read(url.searchParams);
        }
        return Response.json([]);
      },
    },
  });
  return {
    reads, inserts,
    queue: (transactions: ParsedTransaction[], sourceBatchId = 'email-batch') =>
      queueTransactions({ transactions, sourceBatchId, accountId: 27, importSetupId: 1, supabase }),
  };
}

it('checks exact pairs and names beyond the first page without matching crossed dates or amounts', async () => {
  const first = '2026-01-01', second = '2026-01-02';
  const { queue, inserts, reads } = database(params => Response.json(
    params.get('offset') === '0'
      ? Array.from({ length: 1000 }, () => ({ date: first, total_amount: 2, description: 'Station' }))
      : [
          { date: second, total_amount: '2.00', description: 'Station' },
          { date: first, total_amount: 1, description: 'Bookstore' },
        ]
  ));
  const count = await queue([
    charge('different-amount', first, 1), charge('same', second, 2),
    charge('different-name', second, 2, 'Farm market'), charge('same', second, 2),
  ]);
  expect(count).toBe(2);
  expect(inserts).toEqual(['different-amount', 'different-name']);
  expect(reads.map(p => p.get('offset'))).toEqual(['0', '1000']);
  for (const params of reads) {
    expect(Object.fromEntries(params)).toMatchObject({
      budget_account_id: 'eq.27', order: 'id.asc', date: 'in.(2026-01-01,2026-01-02)', total_amount: 'in.(1,2)',
    });
  }
});

it('batches a long statement and leaves manual duplicates for review', async () => {
  const { queue, reads } = database(() => Response.json([]));
  const rows = Array.from({ length: 201 }, (_, i) => charge(String(i), '2026-01-01', i + 1));
  expect(await queue(rows)).toBe(201);
  expect(reads).toHaveLength(3);
  expect(await queue(rows, 'manual-file')).toBe(201);
  expect(reads).toHaveLength(3);
});

it('does not queue any rows when a duplicate check fails', async () => {
  const { queue, inserts } = database(() => Response.json({ message: 'Read failed' }, { status: 400 }));
  await expect(queue([charge('new', '2026-01-01', 5)])).rejects.toMatchObject({ message: 'Read failed' });
  expect(inserts).toEqual([]);
});

it('reads every matching hash across old batches and bounds encoded provider URLs', async () => {
  const date = '2026-01-01';
  const transactions = Array.from({ length: 101 }, (_, i) =>
    charge('plaid:' + i.toString(16).padStart(64, '0') + ':separate:' + '0'.repeat(36), date, i + 1)
  );
  const urls: URL[] = [];
  const inserted: string[] = [];
  const supabase = createClient('https://example.supabase.co', 'test', {
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        urls.push(url);
        if (init?.method === 'POST') {
          for (const row of JSON.parse(String(init.body))) inserted.push(row.hash);
          return Response.json(null);
        }
        const query = url.searchParams;
        if (!query.get('hash')?.includes(transactions[0].hash)) return Response.json([]);
        const imported = url.pathname.endsWith('/imported_transactions');
        const older = { hash: transactions[0].hash, source_batch_id: 'manual-old', status: 'rejected' };
        return Response.json(query.get('offset') === '0'
          ? Array.from({ length: 1000 }, () => older)
          : [{ hash: transactions[imported ? 1 : 2].hash, source_batch_id: 'email-batch', status: 'pending' }]);
      },
    },
  });
  await queueTransactions({ transactions, sourceBatchId: 'email-batch', accountId: 27, importSetupId: 1, supabase });
  expect(inserted).toEqual(transactions.slice(3).map(t => t.hash));
  expect(urls.every(url => url.href.length < 8192)).toBe(true);
  for (const { searchParams } of urls.filter(url => url.searchParams.has('hash'))) {
    expect(searchParams.get('account_id')).toBe('eq.27');
    expect(searchParams.get('order')).toBe('id.asc');
  }
});
