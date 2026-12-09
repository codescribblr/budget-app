import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/automatic-imports/queue/route';

const mocks = vi.hoisted(() => ({ rows: vi.fn(), access: vi.fn(), budget: vi.fn() }));
vi.mock('@/lib/automatic-imports/queue-manager', () => ({ getQueuedImports: mocks.rows, getQueuedImportBatches: vi.fn() }));
vi.mock('@/lib/account-context', () => ({ getActiveAccountId: mocks.budget }));
vi.mock('@/lib/api-helpers', () => ({ checkWriteAccess: mocks.access }));

const open = (body?: string) => POST(new Request('https://example.test/api/automatic-imports/queue?batchId=test&forReview=true', { method: 'POST', body }));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.budget.mockResolvedValue(1);
  mocks.rows.mockResolvedValue([{ id: 27 }]);
});

it.each([undefined, '', '{}', '{"expectedBudgetId":1}'])('opens review with optional request data (%s)', async body => {
  const response = await open(body);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ imports: [{ id: 27 }] });
  expect(mocks.rows).toHaveBeenCalledWith({ batchId: 'test', forReview: true, startReview: true });
});

it.each([['{"expectedBudgetId":2}', 409], ['{', 400], ['null', 400]] as const)('rejects invalid review options before marking the batch (%s)', async (body, status) => {
  expect((await open(body)).status).toBe(status);
  expect(mocks.rows).not.toHaveBeenCalled();
});
