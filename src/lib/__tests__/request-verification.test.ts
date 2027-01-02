import { AsyncLocalStorage } from 'node:async_hooks';
import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { runWithExternalApiOverride } from '../external-api-overrides';
import { getAuthenticatedUser } from '../supabase-queries';

const request = new AsyncLocalStorage<{ id: string }>();
const verify = vi.fn(async () => {
  const id = request.getStore()?.id;
  return { data: { user: id ? { id } : null }, error: null };
});

vi.mock('next/headers', () => ({
  cookies: async () => {
    const current = request.getStore();
    if (!current) throw Error('Missing request');
    return current;
  },
}));
vi.mock('../supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: verify } }),
}));

it('shares one pending verification per HTTP request, even while requests overlap', async () => {
  const calls = ['A', 'B', 'A'].map(id => request.run({ id }, async () => {
    const [a, b] = await Promise.all([getAuthenticatedUser(), getAuthenticatedUser()]);
    expect(a).toBe(b);
    expect(a.user.id).toBe(id);
    expect(await getAuthenticatedUser()).toBe(a);
    return a;
  }));
  const [first, , again] = await Promise.all(calls);
  expect(first).not.toBe(again);
  expect(verify).toHaveBeenCalledTimes(3);
});

it('keeps the API key separate and rechecks the next request after a failure', async () => {
  await expect(request.run({ id: '' }, getAuthenticatedUser)).rejects.toThrow('Unauthorized');
  await request.run({ id: 'browser' }, async () => {
    const session = await getAuthenticatedUser();
    const supabase = {
      auth: { admin: { getUserById: async (id: string) => ({ data: { user: { id } } }) } },
    } as unknown as SupabaseClient;
    const external = await runWithExternalApiOverride(
      { auth: { userId: 'agent', supabase }, accountId: 12 }, getAuthenticatedUser,
    );
    expect(external.user.id).toBe('agent');
    expect(await getAuthenticatedUser()).toBe(session);
    expect(session.user.id).toBe('browser');
  });
});
