import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { POST } from '@/app/api/import/check-duplicates/route';
import { getAuthenticatedUser } from '@/lib/supabase-queries';

vi.mock('@/lib/account-context', () => ({ getActiveAccountId: async () => 27 }));
vi.mock('@/lib/supabase-queries', () => ({ getAuthenticatedUser: vi.fn() }));

it('checks all 326 Plaid hashes with short request URLs and returns only linked matches', async () => {
  const hashes = Array.from({ length: 326 }, (_, i) => 'plaid:' + i.toString(16).padStart(64, '0'));
  const records = [0, 10, 325].map(id => ({ id, hash: hashes[id], account_id: 27 }));
  const checked: string[] = [];
  const supabase = createClient('https://example.supabase.co', 'test-key', {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        if (url.href.length > 8192) return new Response('Bad Request', { status: 400 });
        if (url.pathname.endsWith('/imported_transactions')) {
          const chunk = url.searchParams.get('hash')!.slice(4, -1).split(',');
          checked.push(...chunk);
          return Response.json(records.filter(record => chunk.includes(record.hash)));
        }
        if (url.pathname.endsWith('/imported_transaction_links')) {
          return Response.json([0, 325].map(id => ({ id, imported_transaction_id: id })));
        }
        if (url.pathname.endsWith('/transactions')) return Response.json([]);
        throw new Error('Unexpected request to ' + url.pathname);
      },
    },
  });
  vi.mocked(getAuthenticatedUser).mockResolvedValue({
    supabase, user: { id: 'test-user' },
  } as Awaited<ReturnType<typeof getAuthenticatedUser>>);

  const transactions = hashes.map(hash => ({ hash, date: '2026-11-28', description: 'Test charge', amount: 10 }));
  const response = await POST(new Request('http://localhost/api/import/check-duplicates', {
    method: 'POST', body: JSON.stringify({ hashes, transactions }),
  }));

  expect(response.status).toBe(200);
  expect(checked).toEqual(hashes);
  expect(await response.json()).toEqual({ duplicates: [hashes[0], hashes[325]] });
});
