import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';

const mocks = vi.hoisted(() => ({ signups: vi.fn(), jobs: vi.fn(), plaid: vi.fn() }));
vi.mock('@/lib/notifications/signup-email', () => ({ sendSignupEmails: mocks.signups }));
vi.mock('@/lib/scheduled-jobs/run-request', () => ({ runJobsRequest: mocks.jobs }));
vi.mock('@/lib/plaid/link', () => ({ tick: mocks.plaid }));

const request = (secret: string) => new NextRequest('https://example.test/api/cron/run-jobs', {
  headers: { authorization: 'Bearer ' + secret },
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('SCHEDULED_JOBS_ENABLED', 'true');
  vi.stubEnv('CRON_SECRET', 'test-only');
  mocks.jobs.mockResolvedValue(new Response());
});
afterEach(() => { vi.unstubAllEnvs(); });

it('never triggers the mail worker without the dispatcher secret', async () => {
  await GET(request('wrong'));
  expect(mocks.signups).not.toHaveBeenCalled();
  expect(mocks.plaid).not.toHaveBeenCalled();
});
it('keeps the other checks running and reports an email failure without private details', async () => {
  mocks.signups.mockRejectedValue(Error('sensitive'));
  const response = await GET(request('test-only'));
  expect(mocks.jobs).toHaveBeenCalledOnce();
  expect(mocks.plaid).toHaveBeenCalledOnce();
  expect(mocks.signups).toHaveBeenCalledOnce();
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain('sensitive');
});
