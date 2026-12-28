import { createServiceRoleClient } from '@/lib/supabase/server';
import { isPremiumUser, PremiumRequiredError } from '@/lib/subscription-utils';
import type { ApiKeyRecord, ApiScope, ExternalApiContext } from './types';
import { InvalidApiKeyError } from './scopes';
import { AGENT_KEY_PREFIX, extractBearerToken, getKeyPrefix, verifyApiKey } from './key-crypto';
import { EXTERNAL_API_PREMIUM_DISABLED_MESSAGE } from './constants';

export async function authenticateApiKeyRequest(
  authorizationHeader: string | null
): Promise<ExternalApiContext> {
  const token = extractBearerToken(authorizationHeader);
  if (!token) {
    throw new InvalidApiKeyError('Missing Bearer token');
  }
  if (token.startsWith(AGENT_KEY_PREFIX)) {
    throw new InvalidApiKeyError('This key is for AI agents and only works at /mcp');
  }
  return contextForKey(await findKey(token));
}

/** The saved record of a key that has not been revoked or expired. */
export async function findKey(token: string, expired = 'API key has expired'): Promise<ApiKeyRecord> {
  const prefix = getKeyPrefix(token);
  const supabase = createServiceRoleClient();

  const { data: candidates, error } = await supabase
    .from('api_keys')
    .select('*')
    .eq('key_prefix', prefix)
    .is('revoked_at', null);

  if (error) {
    console.error('Error looking up API key:', error);
    throw new InvalidApiKeyError();
  }

  const keyRecord = (candidates ?? []).find((candidate) => verifyApiKey(token, candidate.key_hash));
  if (!keyRecord) {
    throw new InvalidApiKeyError();
  }

  if (keyRecord.expires_at && new Date(keyRecord.expires_at) < new Date()) {
    throw new InvalidApiKeyError(expired);
  }

  return keyRecord;
}

/** What a verified key or agent connection may do, once its budget is known to have Premium. */
export async function contextForKey(keyRecord: ApiKeyRecord): Promise<ExternalApiContext> {
  await requirePremiumAccount(keyRecord.budget_account_id);

  // Best effort. A query only runs once something waits on it, so don't drop the `then`.
  const now = new Date().toISOString();
  createServiceRoleClient()
    .from('api_keys')
    .update({ last_used_at: now, updated_at: now })
    .eq('id', keyRecord.id)
    .then(({ error }) => {
      if (error) console.error('Error recording API key use:', error);
    });

  return {
    apiKeyId: keyRecord.id,
    budgetAccountId: keyRecord.budget_account_id,
    createdBy: keyRecord.created_by,
    permissions: (keyRecord.permissions ?? []) as ApiScope[],
    keyName: keyRecord.name,
  };
}

export async function requirePremiumAccount(accountId: number): Promise<void> {
  const supabase = createServiceRoleClient();
  const { data: subscription, error } = await supabase
    .from('user_subscriptions')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();

  if (error) {
    console.error('Error fetching subscription for external API:', error);
    throw new PremiumRequiredError(EXTERNAL_API_PREMIUM_DISABLED_MESSAGE);
  }

  if (!isPremiumUser(subscription)) {
    throw new PremiumRequiredError(EXTERNAL_API_PREMIUM_DISABLED_MESSAGE);
  }
}

export async function isExternalApiAccessEnabled(accountId: number): Promise<boolean> {
  try {
    await requirePremiumAccount(accountId);
    return true;
  } catch {
    return false;
  }
}

export async function cleanupApiKeyUsageLogs(retentionDays = 90): Promise<number> {
  const supabase = createServiceRoleClient();
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000).toISOString();

  const { data, error } = await supabase
    .from('api_key_usage_log')
    .delete()
    .lt('created_at', cutoff)
    .select('id');

  if (error) throw error;
  return data?.length ?? 0;
}

export async function logApiKeyUsage(params: {
  apiKeyId: string;
  method: string;
  path: string;
  scopeUsed: string | null;
  statusCode: number;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<void> {
  try {
    const supabase = createServiceRoleClient();
    await supabase.from('api_key_usage_log').insert({
      api_key_id: params.apiKeyId,
      method: params.method,
      path: params.path,
      scope_used: params.scopeUsed,
      status_code: params.statusCode,
      ip_address: params.ipAddress,
      user_agent: params.userAgent,
    });
  } catch (error) {
    console.error('Failed to log API key usage:', error);
  }
}
