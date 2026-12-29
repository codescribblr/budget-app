import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as getDomain } from '../email-domain/route';
import { POST } from './route';

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('@/lib/supabase-queries', () => ({
  getAuthenticatedUser: async () => ({ supabase: { from }, user: { id: 'user' } }),
}));
vi.mock('@/lib/account-context', () => ({ getActiveAccountId: async () => 7 }));
vi.mock('@/lib/api-helpers', () => ({ checkWriteAccess: async () => null, checkInBudget: async () => null }));

function createSetup() {
  return POST(new Request('https://jarback.com/api/automatic-imports/setups', {
    method: 'POST',
    body: JSON.stringify({ source_type: 'email', source_identifier: 'setup-42@old.example.test' }),
  }));
}

describe('email forwarding addresses', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

  it('advertises and assigns only the primary receiving address', async () => {
    vi.stubEnv('RESEND_RECEIVING_DOMAIN', ' Imports.Jarback.com ');
    vi.stubEnv('RESEND_RECEIVING_DOMAIN_ALIASES', 'old.example.test');
    expect(await (await getDomain()).json()).toEqual({ configured: true, domain: 'imports.jarback.com' });

    const address = 'setup-42@imports.jarback.com';
    const update = vi.fn().mockReturnThis();
    from.mockReturnValue({
      insert: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), update,
      single: vi.fn().mockResolvedValueOnce({ data: { id: 42 } }).mockResolvedValueOnce({ data: { id: 42, source_identifier: address } }),
    });
    expect((await createSetup()).status).toBe(200);
    expect(update).toHaveBeenCalledWith({
      source_identifier: address,
      source_config: { email_address: address, forwarding_enabled: true },
    });
  });

  it.each(['', 'user@example.test', 'example.test,old.example.test', 'https://example.test'])(
    'never creates a setup with an invalid receiving domain (%s)', async value => {
      vi.stubEnv('RESEND_RECEIVING_DOMAIN', value);
      vi.stubEnv('RESEND_RECEIVING_DOMAIN_ALIASES', 'old.example.test');
      expect(await (await getDomain()).json()).toEqual({ configured: false, domain: null });
      expect((await createSetup()).status).toBe(503);
      expect(from).not.toHaveBeenCalled();
    },
  );
});
