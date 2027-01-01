import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(), send: vi.fn(), claim: vi.fn(), confirm: vi.fn(), client: vi.fn(),
}));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('resend', () => ({ Resend: class { emails = { send: mocks.send }; } }));
vi.mock('@/lib/supabase/server', () => ({ createServiceRoleClient: mocks.client }));

import { register } from '@/instrumentation';
import { scheduleSignupEmail, sendSignupEmails, signupEmailReady } from '../signup-email';

const signup = {
  user_id: 'aa111111-2222-4333-8444-555555555555',
  signed_up_at: '2027-02-01T10:30:00Z', attempts: 1, recipient: 'admin@example.test',
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  for (const [key, value] of Object.entries({
    NODE_ENV: 'production', NEXT_RUNTIME: 'nodejs', NEXT_PHASE: '', NEXT_PUBLIC_DEPLOYMENT_MODE: '',
    NEXT_PUBLIC_APP_URL: 'https://jarback.com', NEXT_PUBLIC_SUPABASE_URL: 'https://yhmexgwdytmyqourkivz.supabase.co',
    CRON_SECRET: 'fake', SUPABASE_SERVICE_ROLE_KEY: 'fake', SMTP_EMAIL_PASSWORD: 'fake',
    SMTP_FROM_EMAIL: 'alerts@example.test', APP_MAINTENANCE_MODE: 'off', SCHEDULED_JOBS_ENABLED: 'true',
    LEGACY_HOST_REDIRECT: '',
  })) vi.stubEnv(key, value);
  mocks.claim.mockResolvedValue({ data: [] });
  mocks.send.mockResolvedValue({ data: { id: 'accepted' } });
  mocks.confirm.mockResolvedValue({ data: { user_id: signup.user_id } });
  mocks.client.mockReturnValue({
    rpc: (name: string, args: unknown) => ({ abortSignal: () => mocks.claim(name, args) }),
    from(table: string) {
      const filters: Record<string, unknown> = {};
      return { update(patch: unknown) {
        const query = {
          eq(key: string, value: unknown) { filters[key] = value; return query; },
          is(key: string, value: unknown) { filters[key] = value; return query; },
          select: () => query, abortSignal: () => query,
          maybeSingle: () => mocks.confirm(table, filters, patch),
        };
        return query;
      } };
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('signup email safety and delivery', () => {
  it.each([
    ['NODE_ENV', 'development'], ['NODE_ENV', 'test'], ['NEXT_RUNTIME', 'edge'],
    ['NEXT_PHASE', 'phase-production-build'], ['NEXT_PUBLIC_DEPLOYMENT_MODE', 'staging'],
    ['NEXT_PUBLIC_DEPLOYMENT_MODE', 'smoke'], ['NEXT_PUBLIC_APP_URL', 'https://preview.example.test'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'https://testing.supabase.co'], ['APP_MAINTENANCE_MODE', 'on'],
    ['SCHEDULED_JOBS_ENABLED', 'false'], ['LEGACY_HOST_REDIRECT', 'https://jarback.com'],
    ['CRON_SECRET', ''], ['SUPABASE_SERVICE_ROLE_KEY', ''], ['SMTP_EMAIL_PASSWORD', ' '], ['SMTP_FROM_EMAIL', ''],
  ])('does not start, claim or send with %s=%s', async (key, value) => {
    vi.stubEnv(key, value);
    expect(signupEmailReady()).toBe(false);
    await register();
    scheduleSignupEmail(signup.user_id);
    await sendSignupEmails().catch(() => {});
    await vi.advanceTimersByTimeAsync(65_000);
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.client).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('defers work until after authentication and only claims the current login', async () => {
    mocks.claim.mockResolvedValue({ data: [signup] });
    scheduleSignupEmail(signup.user_id);
    expect(mocks.claim).not.toHaveBeenCalled();
    await mocks.after.mock.calls[0][0]();
    expect(mocks.claim).toHaveBeenCalledWith('claim_signup_emails', { p_user_id: signup.user_id });
    const [message, options] = mocks.send.mock.calls[0];
    expect(message.to).toEqual([signup.recipient]);
    expect(message.text).toContain('https://jarback.com/admin/users/' + signup.user_id);
    expect(message.text).not.toContain('@');
    expect(options.idempotencyKey).toBe('jarback-signup/' + signup.user_id);
    expect(mocks.confirm).toHaveBeenCalledWith('signup_email_outbox',
      { user_id: signup.user_id, attempts: 1, sent_at: null }, { sent_at: expect.any(String) });
  });

  it('keeps authentication successful if the after hook or queue is unavailable', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.after.mockImplementationOnce(() => { throw Error('private details'); });
    expect(() => scheduleSignupEmail(signup.user_id)).not.toThrow();
    mocks.claim.mockResolvedValue({ error: Error('private details') });
    scheduleSignupEmail(signup.user_id);
    await mocks.after.mock.calls[1][0]();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain('private details');
  });

  it('leaves uncertain sends due for retry, reusing the same message and provider key', async () => {
    mocks.claim.mockResolvedValueOnce({ data: [signup] }).mockResolvedValueOnce({ data: [{ ...signup, attempts: 2 }] });
    mocks.confirm.mockResolvedValueOnce({ data: null });
    await expect(sendSignupEmails()).rejects.toThrow('could not be confirmed');
    await sendSignupEmails();
    expect(mocks.send.mock.calls[1][0]).toEqual(mocks.send.mock.calls[0][0]);
    expect(mocks.send.mock.calls[1][1].idempotencyKey).toBe(mocks.send.mock.calls[0][1].idempotencyKey);
    expect(mocks.confirm.mock.calls[1][1].attempts).toBe(2);
  });

  it('does not confirm a failed send or block the next signup', async () => {
    mocks.claim.mockResolvedValue({ data: [signup, { ...signup, user_id: 'second' }] });
    mocks.send.mockResolvedValueOnce({ error: { message: 'provider error' } });
    await expect(sendSignupEmails()).rejects.toThrow('could not be confirmed');
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm.mock.calls[0][1].user_id).toBe('second');
  });

  it('does not send a later message after the batch deadline', async () => {
    mocks.claim.mockResolvedValue({ data: [signup, { ...signup, user_id: 'second' }] });
    mocks.send.mockImplementationOnce(() => {
      vi.setSystemTime(Date.now() + 300_000);
      return { data: { id: 'accepted' } };
    });
    await expect(sendSignupEmails()).rejects.toThrow('too long');
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it('runs one idle check per minute on the production server, even after repeated registration', async () => {
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', 'production');
    expect(signupEmailReady()).toBe(true);
    await register();
    await register();
    expect(mocks.claim).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.claim).toHaveBeenCalledExactlyOnceWith('claim_signup_emails', { p_user_id: null });
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
