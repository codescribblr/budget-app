import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as full } from '@/app/api/v1/openapi.json/route';
import { GET as reporting } from '@/app/api/v1/openapi-reporting.json/route';
import { sendInvitationEmail } from '@/lib/email-utils';
import { PRIVACY_EMAIL, SUPPORT_EMAIL } from '@/lib/branding';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('resend', () => ({ Resend: class { emails = { send }; } }));

afterEach(() => vi.unstubAllEnvs());

describe('Jarback public links', () => {
  it('advertises one production origin in the full and reporting API specs', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://jarback.com');
    for (const getSpec of [full, reporting]) {
      const response = await getSpec(new Request('http://localhost:3000/api/v1/openapi.json', {
        headers: { 'x-forwarded-host': 'old.example.test' },
      }));
      expect((await response.json()).servers).toEqual([expect.objectContaining({ url: 'https://jarback.com' })]);
    }
  });

  it('keeps local clients on the development server', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://jarback.com');
    const response = await full(new Request('http://localhost:3001/api/v1/openapi.json'));
    expect((await response.json()).servers[0].url).toBe('http://localhost:3001');
  });

  it('uses Jarback contact addresses, invitation links and artwork', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://jarback.com');
    vi.stubEnv('SMTP_FROM_EMAIL', 'noreply@jarback.com');
    vi.stubEnv('SMTP_EMAIL_PASSWORD', 'test-only');
    send.mockResolvedValue({ data: { id: 'test' }, error: null });
    await sendInvitationEmail('invitee@example.test', 'sample-token', 'Home', 'Inviter', 'owner@example.test', 'viewer');
    expect(SUPPORT_EMAIL).toBe('support@jarback.com');
    expect(PRIVACY_EMAIL).toBe('privacy@jarback.com');
    const message = send.mock.calls[0][0];
    expect(message.from).toBe('Jarback <noreply@jarback.com>');
    expect(message.html).toContain('href="https://jarback.com/invite/sample-token"');
    expect(message.html).toContain('src="https://jarback.com/brand/jarback-192.png"');
  });
});
