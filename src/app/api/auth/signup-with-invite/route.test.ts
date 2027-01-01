import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  service: vi.fn(), visit: vi.fn(), email: vi.fn(), createUser: vi.fn(),
}));
vi.mock('@/lib/growth/visit-server', () => ({ scheduleVisitConfirmation: mocks.visit }));
vi.mock('@/lib/notifications/signup-email', () => ({ scheduleSignupEmail: mocks.email }));
vi.mock('@/lib/supabase/server', () => ({ createServiceRoleClient: mocks.service }));

const email = 'guest@example.test';
const request = () => new NextRequest('https://jarback.test/api/auth/signup-with-invite', {
  method: 'POST', body: JSON.stringify({ email, password: 'synthetic', inviteToken: 'example' }),
});

describe('invite signup reporting', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
      single: async () => ({ data: { email, expires_at: new Date(Date.now() + 60_000).toISOString() } }),
    };
    mocks.service.mockReturnValue({
      from: () => query, auth: { admin: { listUsers: async () => ({ data: { users: [] } }), createUser: mocks.createUser } },
    });
  });

  it('uses the new ID returned by auth after an invitation succeeds', async () => {
    mocks.createUser.mockResolvedValue({ data: { user: { id: 'new-user', email } } });
    const input = request();
    expect((await POST(input)).status).toBe(200);
    expect(mocks.visit).toHaveBeenCalledExactlyOnceWith(input, 'new-user');
    expect(mocks.email).toHaveBeenCalledExactlyOnceWith('new-user');
  });

  it('does not report an account when the invitation fails', async () => {
    const input = new NextRequest('https://jarback.test/api/auth/signup-with-invite', { method: 'POST', body: '{}' });
    expect((await POST(input)).status).toBe(400);
    expect(mocks.visit).not.toHaveBeenCalled();
    expect(mocks.email).not.toHaveBeenCalled();
  });
});
