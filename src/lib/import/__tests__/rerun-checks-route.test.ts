import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/import/queue/[batchId]/processing-status/route';

const mock = vi.hoisted(() => ({ single: vi.fn(), update: vi.fn(), eq: vi.fn(), access: vi.fn() }));
vi.mock('@/lib/api-helpers', () => ({ checkWriteAccess: mock.access }));
vi.mock('@/lib/account-context', () => ({ getActiveAccountId: async () => 27 }));
vi.mock('@/lib/supabase-queries', () => ({
  getAuthenticatedUser: async () => {
    const query = {
      select: () => query, order: () => query, limit: () => query,
      eq: mock.eq, update: mock.update, maybeSingle: mock.single,
    };
    mock.eq.mockReturnValue(query);
    mock.update.mockReturnValue(query);
    return { supabase: { from: () => query } };
  },
}));
const requestId = '3c6cc55d-9f09-46e5-af46-2865adbbe584';
const run = (budgetId = 27, onlyIfUnchecked = false) => POST(new Request('http://localhost', {
  method: 'POST', body: JSON.stringify({ budgetId, requestId, onlyIfUnchecked }),
}), { params: Promise.resolve({ batchId: 'batch' }) });
const first = (tasks: object | null) => ({ data: { id: 10, revision: 'original', status: 'pending', processing_tasks: tasks } });
beforeEach(() => vi.resetAllMocks());

it.each([null, { csv_mapping: true, import_defaults_assignment: true, ai_categorization: false }])(
  'starts duplicate and category checks while keeping the other saved steps', async (tasks) => {
    mock.single.mockResolvedValueOnce(first(tasks)).mockResolvedValueOnce({ data: { id: 10 } });
    expect((await run()).status).toBe(200);
    expect(mock.update).toHaveBeenCalledWith({ processing_tasks: {
      ...tasks, duplicate_detection: false, categorization: false, recheck_id: requestId, recheck_since: expect.any(String),
    } });
    expect(mock.eq).toHaveBeenCalledWith('revision', 'original');
    expect(mock.eq).toHaveBeenCalledWith('account_id', 27);
    expect(mock.eq).toHaveBeenCalledWith('source_batch_id', 'batch');
  },
);
it.each([{ duplicate_detection: true, categorization: false }, { duplicate_detection: true, categorization: true, recheck_id: requestId }])(
  'resumes an unfinished run or an already handled request', async tasks => {
    mock.single.mockResolvedValueOnce(first(tasks));
    expect((await run()).status).toBe(200);
    expect(mock.update).not.toHaveBeenCalled();
  },
);
it('stops on a budget switch, permission denial, or concurrent row edit', async () => {
  expect((await run(33)).status).toBe(409);
  mock.access.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect((await run()).status).toBe(403);
  expect(mock.single).not.toHaveBeenCalled();
  mock.single.mockResolvedValueOnce(first({})).mockResolvedValueOnce({ data: null });
  expect((await run()).status).toBe(409);
});

it('does not restart a job that finished after a bulk run was planned', async () => {
  mock.single.mockResolvedValueOnce(first({ duplicate_detection: true, categorization: true }));
  expect((await run(27, true)).status).toBe(200);
  expect(mock.update).not.toHaveBeenCalled();
});
