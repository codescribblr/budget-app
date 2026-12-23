import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/categorize/route';
import { processTransactions, requestClassicCategorySuggestions } from '@/lib/csv-parser-helpers';
import type { ParsedTransaction } from '@/lib/import-types';

const mocks = vi.hoisted(() => ({
  history: vi.fn(), fallback: vi.fn(), access: vi.fn(), checkpoint: vi.fn(),
}));
vi.mock('@/lib/import/categorization-server', () => ({ categoryContext: mocks.history }));
vi.mock('@/lib/smart-categorizer-supabase', () => ({ getSmartCategorySuggestion: mocks.fallback }));
vi.mock('@/lib/account-context', () => ({ getActiveAccountId: async () => 42 }));
vi.mock('@/lib/api-helpers', () => ({ checkWriteAccess: mocks.access }));
vi.mock('@/lib/supabase-queries', () => ({
  getAuthenticatedUser: async () => ({ supabase: 'db' }),
  getAllCategories: async () => [{ id: 10, name: 'Internet' }],
}));
vi.mock('@/lib/processing-tasks-server', () => ({ markTaskCompleteForBatchServer: mocks.checkpoint }));

function transaction(id: string, patch: Partial<ParsedTransaction> = {}): ParsedTransaction {
  return {
    id, hash: id, budgetId: 42, merchant: 'Spectrum', description: 'SPECTRUM BILL',
    transaction_type: 'expense', amount: 50, date: '2026-11-05', originalData: '{}',
    isDuplicate: false, status: 'pending', splits: [], ...patch,
  };
}
const post = (body: unknown) => POST(new Request('http://localhost/api/categorize', {
  method: 'POST', body: JSON.stringify(body),
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.access.mockResolvedValue(null);
  mocks.fallback.mockResolvedValue({ categoryId: 10, source: 'learned', confidence: 0.8 });
  mocks.history.mockImplementation(async (_db, _budget, rows) => ({
    suggestions: rows.map((row: Record<string, unknown>) => ({
      history: { scope: row.target_account_id === 8 ? 'budget' : 'account' },
      categoryId: row.transaction_type === 'income' ? 40 : row.target_credit_card_id ? 30 : 20,
    })),
  }));
  vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
    if (url === '/api/import/link-merchants') return Response.json({ linked: 0 });
    if (url === '/api/categories') return Response.json([{ id: 20, name: 'Rental Utilities' }]);
    if (url === '/api/categorize') return post(JSON.parse(String(options?.body)));
    throw new Error('Unexpected request ' + url);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('classic account-aware categorization', () => {
  it('uses each row’s final target, including defaults, and excludes duplicates', async () => {
    const rows = [
      transaction('default'),
      transaction('other account', { account_id: 8 }),
      transaction('duplicate', { isDuplicate: true, account_id: 12 }),
      transaction('same ID on a card', { credit_card_id: 7 }),
      transaction('repeated', { account_id: 7 }),
      transaction('refund', { transaction_type: 'income' }),
      transaction('unassigned', { account_id: null, credit_card_id: null }),
    ];
    const result = await processTransactions(rows, 7, null, true, undefined, undefined, undefined, {
      processingTasks: { duplicate_detection: true },
    });
    expect(result.map(row => row.suggestedCategory)).toEqual([20, 10, undefined, 30, 20, 40, 10]);
    expect(result[0].splits[0].categoryName).toBe('Rental Utilities');
    expect(result[3]).toMatchObject({ account_id: null, credit_card_id: 7 });
    expect(mocks.history).toHaveBeenCalledOnce();
    expect(mocks.history.mock.calls[0].slice(0, 2)).toEqual(['db', 42]);
    expect(mocks.history.mock.calls[0][2]).toHaveLength(4);
    expect(mocks.fallback).toHaveBeenCalledOnce();
  });

  it('keeps manual reruns aligned across history batches and marks completion once', async () => {
    const rows = Array.from({ length: 101 }, (_, i) =>
      transaction(String(i), { account_id: i + 1, description: 'Spectrum ' + i }));
    const result = await requestClassicCategorySuggestions(rows, rows.map((_, i) => i), 'batch');
    expect(mocks.history.mock.calls.map(call => call[2].length)).toEqual([100, 1]);
    expect(result[7]?.categoryId).toBe(10);
    expect(result[100]?.categoryId).toBe(20);
    expect(mocks.checkpoint).toHaveBeenCalledExactlyOnceWith('batch', 'categorization');
  });

  it('falls back for an unusable card suggestion without overriding explicit accounts', async () => {
    mocks.history.mockResolvedValueOnce({ suggestions: [
      { history: { scope: 'account' }, categoryId: null },
      { history: { scope: 'account' }, categoryId: 20 },
    ] });
    const rows = [transaction('default card'), transaction('bank', { account_id: 7 })];
    const result = await processTransactions(rows, null, 9, true, undefined, undefined, undefined, {
      processingTasks: { duplicate_detection: true },
    });
    expect(result[0]).toMatchObject({ credit_card_id: 9, account_id: null, suggestedCategory: 10 });
    expect(result[1]).toMatchObject({ account_id: 7, credit_card_id: null, suggestedCategory: 20 });
    expect(mocks.fallback).toHaveBeenCalledOnce();
  });

  it('preserves merchant-only clients and classic fallback confidence', async () => {
    const response = await post({ merchants: ['Spectrum', 'Spectrum'] });
    expect((await response.json()).suggestions).toEqual(Array(2).fill({
      merchant: 'Spectrum', categoryId: 10, source: 'learned', confidence: 0.8,
    }));
    expect(mocks.history).not.toHaveBeenCalled();
    expect(mocks.fallback).toHaveBeenCalledOnce();
    expect(mocks.access).not.toHaveBeenCalled();
  });

  it('rejects stale budgets, conflicting targets, or denied access before resolving merchants', async () => {
    const target = {
      merchant: 'Spectrum', description: 'SPECTRUM BILL', transaction_type: 'expense',
      target_account_id: 7, target_credit_card_id: null,
    };
    expect((await post({ merchants: [target], expectedBudgetId: 99 })).status).toBe(409);
    expect((await post({ merchants: ['Spectrum'], expectedBudgetId: 99 })).status).toBe(409);
    expect((await post({ merchants: [{ ...target, target_credit_card_id: 7 }] })).status).toBe(400);
    mocks.access.mockResolvedValue(new Response('', { status: 403 }));
    expect((await post({ merchants: [target], batchId: 'blocked' })).status).toBe(403);
    expect(mocks.history).not.toHaveBeenCalled();
    expect(mocks.fallback).not.toHaveBeenCalled();
    expect(mocks.checkpoint).not.toHaveBeenCalled();
  });
});
