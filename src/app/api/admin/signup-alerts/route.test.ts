import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/admin', () => ({ requireAdmin: mocks.admin }));
vi.mock('@/lib/supabase/server', () => ({ createServiceRoleClient: () => ({ rpc: mocks.rpc }) }));

const request = (origin: string | null = 'https://jarback.com') => new Request('https://jarback.com/api/admin/signup-alerts', {
  method: 'POST', headers: origin ? { origin } : {},
  body: JSON.stringify({ user_id: 'someone-else', email: 'outside@example.test' }),
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue({ user: { id: 'current-admin' } });
  mocks.rpc.mockResolvedValue({ data: 'enabled' });
});

describe('private signup alert enrollment', () => {
  it('only enables the signed-in admin even if a destination is provided', async () => {
    const response = await POST(request());
    expect(await response.json()).toEqual({ enabled: true });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('enable_signup_emails', { p_user_id: 'current-admin' });
  });
  it.each([null, 'https://outside.example.test'])('rejects an invalid origin %s', async (origin) => {
    expect((await POST(request(origin))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('requires admin access', async () => {
    mocks.admin.mockRejectedValue(Error('unauthorized'));
    expect((await POST(request())).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each([['forbidden', 403], ['taken', 409], [null, 503]])('fails closed on %s', async (data, status) => {
    mocks.rpc.mockResolvedValue({ data });
    expect((await POST(request())).status).toBe(status);
  });
});
