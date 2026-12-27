import { AsyncLocalStorage } from 'node:async_hooks';
import type { SupabaseClient } from '@supabase/supabase-js';

interface ExternalApiOverride {
  auth: { userId: string; supabase: SupabaseClient };
  accountId: number;
}

// Scoped to one request's async work. A module variable here would leak one
// caller's budget into every other request the same process is serving.
const storage = new AsyncLocalStorage<ExternalApiOverride>();

export function runWithExternalApiOverride<T>(override: ExternalApiOverride, fn: () => Promise<T>): Promise<T> {
  return storage.run(override, fn);
}

export function getExternalApiAuthOverride(): ExternalApiOverride['auth'] | null {
  return storage.getStore()?.auth ?? null;
}

export function getExternalApiAccountOverride(): number | null {
  return storage.getStore()?.accountId ?? null;
}
