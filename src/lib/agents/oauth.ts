import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAuthError, OAuthErrorCode } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { accessPermissions, canWrite, InvalidApiKeyError, type AgentAccess } from '@/lib/external-api/scopes';
import type { ApiKeyRecord } from '@/lib/external-api/types';
import { openForAgent, setAgentBudgets, type AgentAccessGranted } from './budgets';
import { SIGN_IN_SCOPES, WRITE_SCOPE, agentAddress } from './config';

/** Access tokens open the agent address only, never the /api/v1 endpoints. */
export const ACCESS_TOKEN_PREFIX = 'jbk_at_';
const REFRESH_TOKEN_PREFIX = 'jbk_rt_';
const CODE_MINUTES = 5;
const ACCESS_MINUTES = 60;
const REFRESH_DAYS = 180;
/** How long a swapped refresh token is remembered, to catch someone using a copy. */
const REPLACED_DAYS = 30;
/** Lets an app that lost our reply retry with the token it still has. */
const REUSE_GRACE_MS = 60_000;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface AgentClient {
  id: string;
  name: string;
  redirect_uris: string[];
  secret_hash: string | null;
}

const newSecret = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;
const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
const sameText = (a: string, b: string) => {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
};
const fromNow = (ms: number) => new Date(Date.now() + ms).toISOString();
const invalid = (message: string) => new OAuthError(OAuthErrorCode.InvalidRequest, message);
const invalidGrant = (message = 'This sign-in is no longer valid. Connect again.') =>
  new OAuthError(OAuthErrorCode.InvalidGrant, message);

/* ---------- Apps ---------- */

export function isAllowedRedirect(value: string): boolean {
  if (value.length > 2000 || value.includes('#') || !URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.username || url.password) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
}

/** Exact match, except that an app on the person's own computer picks a new port each time. */
export function matchesRedirect(registered: string[], asked: string): boolean {
  if (registered.includes(asked)) return true;
  if (!isAllowedRedirect(asked)) return false;
  const target = new URL(asked);
  if (target.protocol !== 'http:') return false;
  return registered.some((value) => {
    const known = new URL(value);
    return known.protocol === 'http:' && known.pathname === target.pathname && known.search === target.search;
  });
}

/** Google's account linking keeps one refresh token for good and breaks if it changes. */
const returnsToGoogle = (client: AgentClient) =>
  client.redirect_uris.some((uri) => /^oauth-redirect(-\w+)?\.googleusercontent\.com$/.test(new URL(uri).hostname));

const registrationSchema = z.object({
  redirect_uris: z.array(z.string()).min(1).max(10),
  client_name: z.string().optional(),
  token_endpoint_auth_method: z.enum(['none', 'client_secret_post', 'client_secret_basic']).default('client_secret_basic'),
});

export async function registerClient(body: unknown) {
  const parsed = registrationSchema.safeParse(body);
  if (!parsed.success) {
    throw new OAuthError(OAuthErrorCode.InvalidClientMetadata, 'Send redirect_uris and a supported token_endpoint_auth_method.');
  }
  const { redirect_uris, token_endpoint_auth_method } = parsed.data;
  if (!redirect_uris.every(isAllowedRedirect)) {
    throw new OAuthError(OAuthErrorCode.InvalidRedirectUri, 'Redirect addresses must use https, or http on localhost.');
  }
  // The name is shown on the approval page, so keep it to one plain line.
  const name = (parsed.data.client_name ?? '').replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, 80) || 'AI app';
  const secret = token_endpoint_auth_method === 'none' ? null : newSecret('jbk_cs_');
  const { data, error } = await createServiceRoleClient()
    .from('agent_clients')
    .insert({ name, redirect_uris, secret_hash: secret && digest(secret) })
    .select('id,created_at')
    .single();
  if (error) throw error;
  return {
    client_id: data.id as string,
    client_id_issued_at: Math.floor(Date.parse(data.created_at) / 1000),
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    client_name: name,
    redirect_uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method,
    scope: SIGN_IN_SCOPES.join(' '),
  };
}

async function findClient(id: string | undefined | null): Promise<AgentClient | null> {
  if (!id || !UUID.test(id)) return null;
  const { data, error } = await createServiceRoleClient()
    .from('agent_clients')
    .select('id,name,redirect_uris,secret_hash')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Who is calling the token endpoint, from the Basic header or the form. */
export async function authenticateClient(authorization: string | null, form: URLSearchParams): Promise<AgentClient> {
  let id = form.get('client_id');
  let secret = form.get('client_secret');
  const basic = authorization?.match(/^Basic\s+(\S+)$/i)?.[1];
  if (basic) {
    const [user, ...rest] = Buffer.from(basic, 'base64').toString().split(':');
    try {
      id = decodeURIComponent(user);
      secret = decodeURIComponent(rest.join(':'));
    } catch {
      id = null;
    }
  }
  const client = await findClient(id);
  if (!client || (client.secret_hash && !sameText(client.secret_hash, digest(secret ?? '')))) {
    throw new OAuthError(OAuthErrorCode.InvalidClient, 'This app is not registered, or its secret is wrong.');
  }
  return client;
}

/* ---------- Approval ---------- */

export type AuthorizationParams = Partial<
  Record<'client_id' | 'redirect_uri' | 'response_type' | 'code_challenge' | 'code_challenge_method' | 'state' | 'resource', string>
>;

function checkResource(resource: string | null | undefined, origin: string) {
  if (!resource) return;
  const asked = resource.replace(/\/$/, '');
  if (asked !== agentAddress(origin) && asked !== origin) {
    throw new OAuthError(OAuthErrorCode.InvalidTarget, `This site only signs apps in to ${agentAddress(origin)}.`);
  }
}

/** Checks everything about a request before a person is asked to approve it. */
export async function checkAuthorization(params: AuthorizationParams, origin: string) {
  const client = await findClient(params.client_id);
  if (!client) throw invalid('This app is not registered here.');
  if (!params.redirect_uri || !matchesRedirect(client.redirect_uris, params.redirect_uri)) {
    throw invalid('This app asked to return to an address it did not register.');
  }
  if (params.response_type !== 'code') throw invalid('This app asked for a kind of sign-in that is not supported.');
  if (params.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(params.code_challenge ?? '')) {
    throw invalid('This app left out a required security check (PKCE with S256).');
  }
  checkResource(params.resource, origin);
  await keepClient(client);
  return { client, redirectUri: params.redirect_uri, codeChallenge: params.code_challenge! };
}

/** Where to send the browser next. `iss` lets the app confirm who answered. */
export function returnUrl(redirectUri: string, origin: string, state: string | undefined, answer: Record<string, string>) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries({ ...answer, iss: origin })) url.searchParams.set(key, value);
  if (state !== undefined) url.searchParams.set('state', state);
  return url.toString();
}

export async function createCode(
  approval: Awaited<ReturnType<typeof checkAuthorization>>,
  userId: string,
  [firstBudget, ...extraBudgets]: number[],
  access: AgentAccess
): Promise<string> {
  const code = newSecret('jbk_ac_');
  const { error } = await createServiceRoleClient().from('agent_codes').insert({
    code_hash: digest(code),
    client_id: approval.client.id,
    user_id: userId,
    budget_account_id: firstBudget,
    extra_budgets: extraBudgets,
    can_write: access === 'change',
    uploads_only: access === 'upload',
    redirect_uri: approval.redirectUri,
    code_challenge: approval.codeChallenge,
    expires_at: fromNow(CODE_MINUTES * 60_000),
  });
  if (error) throw error;
  return code;
}

/* ---------- Tokens ---------- */

async function endConnection(id: string) {
  const now = new Date().toISOString();
  const { error } = await createServiceRoleClient()
    .from('api_keys')
    .update({ revoked_at: now, updated_at: now })
    .eq('id', id)
    .is('revoked_at', null);
  if (error) throw error;
}

/** Marks an app as in use, so the cleanup leaves it alone. */
async function keepClient(client: AgentClient) {
  const { error } = await createServiceRoleClient()
    .from('agent_clients')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', client.id);
  if (error) throw error;
}

async function issueTokens(connection: { id: string; permissions: string[] }, client: AgentClient, withRefresh: boolean) {
  const access = newSecret(ACCESS_TOKEN_PREFIX);
  const refresh = withRefresh ? newSecret(REFRESH_TOKEN_PREFIX) : null;
  const rows = [{ token_hash: digest(access), api_key_id: connection.id, kind: 'access', expires_at: fromNow(ACCESS_MINUTES * 60_000) }];
  if (refresh) {
    rows.push({ token_hash: digest(refresh), api_key_id: connection.id, kind: 'refresh', expires_at: fromNow(REFRESH_DAYS * 86_400_000) });
  }
  const { error } = await createServiceRoleClient().from('agent_tokens').insert(rows);
  if (error) throw error;
  await keepClient(client);
  return {
    access_token: access,
    token_type: 'Bearer',
    expires_in: ACCESS_MINUTES * 60,
    ...(refresh ? { refresh_token: refresh } : {}),
    scope: SIGN_IN_SCOPES.filter((scope) => scope !== WRITE_SCOPE || canWrite(connection.permissions)).join(' '),
  };
}

async function exchangeCode(client: AgentClient, form: URLSearchParams) {
  const db = createServiceRoleClient();
  const codeHash = digest(form.get('code') ?? '');
  const { data: code, error } = await db.from('agent_codes').select('*').eq('code_hash', codeHash).maybeSingle();
  if (error) throw error;
  if (!code || code.client_id !== client.id) throw invalidGrant();
  if (code.redirect_uri !== form.get('redirect_uri')) throw invalidGrant('redirect_uri does not match the sign-in request.');
  if (!sameText(code.code_challenge, digest(form.get('code_verifier') ?? ''))) throw invalidGrant('code_verifier does not match.');
  if (Date.parse(code.expires_at) <= Date.now()) throw invalidGrant();

  const claimed = await db
    .from('agent_codes')
    .update({ used_at: new Date().toISOString() })
    .eq('code_hash', codeHash)
    .is('used_at', null)
    .select('code_hash');
  if (claimed.error) throw claimed.error;
  if (!claimed.data.length) {
    // Used twice means someone copied it, so end what the first use opened.
    if (code.api_key_id) await endConnection(code.api_key_id);
    throw invalidGrant();
  }

  const connection = await db
    .from('api_keys')
    .insert({
      budget_account_id: code.budget_account_id,
      created_by: code.user_id,
      agent_client_id: client.id,
      name: client.name,
      agent_host: new URL(code.redirect_uri).hostname,
      // Only the tokens below open this row. A key is looked up by its first 20
      // characters, so a longer prefix never matches one.
      key_prefix: 'signed-in agent, no key',
      key_hash: 'none',
      permissions: accessPermissions(code.can_write ? 'change' : code.uploads_only ? 'upload' : 'read'),
    })
    .select('id,permissions')
    .single();
  if (connection.error) throw connection.error;
  const id = connection.data.id as string;

  const linked = await db.from('agent_codes').update({ api_key_id: id }).eq('code_hash', codeHash);
  if (linked.error) throw linked.error;
  const budgets: number[] = [code.budget_account_id, ...code.extra_budgets];
  if (!(await setAgentBudgets(id, code.user_id, budgets))) {
    // One was deleted since they were ticked. They can choose again.
    await endConnection(id);
    throw invalidGrant();
  }
  // Connecting the same app to any of the same budgets again replaces the old connection.
  const older = await db
    .from('api_keys')
    .select('id,budget_account_id,extra:agent_extra_budgets(budget_account_id)')
    .eq('agent_client_id', client.id)
    .eq('created_by', code.user_id)
    .neq('id', id)
    .is('revoked_at', null);
  if (older.error) throw older.error;
  for (const row of older.data) {
    if ([row, ...row.extra].some(({ budget_account_id }) => budgets.includes(budget_account_id))) await endConnection(row.id);
  }
  return issueTokens(connection.data, client, true);
}

async function refreshTokens(client: AgentClient, form: URLSearchParams) {
  const db = createServiceRoleClient();
  const tokenHash = digest(form.get('refresh_token') ?? '');
  const { data: token, error } = await db
    .from('agent_tokens')
    .select('expires_at,replaced_at,connection:api_keys!inner(id,agent_client_id,revoked_at,permissions)')
    .eq('token_hash', tokenHash)
    .eq('kind', 'refresh')
    .maybeSingle();
  if (error) throw error;
  const connection = token?.connection as unknown as
    | { id: string; agent_client_id: string; revoked_at: string | null; permissions: string[] }
    | undefined;
  if (!token || !connection || connection.agent_client_id !== client.id || connection.revoked_at) throw invalidGrant();
  if (Date.parse(token.expires_at) <= Date.now()) throw invalidGrant();
  if (token.replaced_at && Date.now() - Date.parse(token.replaced_at) > REUSE_GRACE_MS) {
    await endConnection(connection.id);
    throw invalidGrant();
  }
  const rotate = !client.secret_hash && !returnsToGoogle(client);
  if (!token.replaced_at) {
    const kept = await db
      .from('agent_tokens')
      .update(
        rotate
          ? { replaced_at: new Date().toISOString(), expires_at: fromNow(REPLACED_DAYS * 86_400_000) }
          : { expires_at: fromNow(REFRESH_DAYS * 86_400_000) }
      )
      .eq('token_hash', tokenHash)
      .is('replaced_at', null);
    if (kept.error) throw kept.error;
  }
  return issueTokens(connection, client, rotate);
}

export async function grantTokens(client: AgentClient, form: URLSearchParams, origin: string) {
  checkResource(form.get('resource'), origin);
  switch (form.get('grant_type')) {
    case 'authorization_code':
      return exchangeCode(client, form);
    case 'refresh_token':
      return refreshTokens(client, form);
    default:
      throw new OAuthError(OAuthErrorCode.UnsupportedGrantType, 'Use authorization_code or refresh_token.');
  }
}

/** An app signing itself out ends the whole connection, whichever token it sends. */
export async function revokeToken(client: AgentClient, token: string) {
  const { data, error } = await createServiceRoleClient()
    .from('agent_tokens')
    .select('connection:api_keys!inner(id,agent_client_id)')
    .eq('token_hash', digest(token))
    .maybeSingle();
  if (error) throw error;
  const connection = data?.connection as unknown as { id: string; agent_client_id: string } | undefined;
  if (connection?.agent_client_id === client.id) await endConnection(connection.id);
}

export async function authenticateAccessToken(token: string): Promise<AgentAccessGranted> {
  const { data, error } = await createServiceRoleClient()
    .from('agent_tokens')
    .select('expires_at,connection:api_keys!inner(*)')
    .eq('token_hash', digest(token))
    .eq('kind', 'access')
    .maybeSingle();
  if (error) throw error;
  const connection = data?.connection as unknown as ApiKeyRecord | undefined;
  const live = data && connection && !connection.revoked_at && Date.parse(data.expires_at) > Date.now();
  const granted = live ? await openForAgent(connection) : null;
  if (!granted) throw new InvalidApiKeyError('This connection has ended or needs to sign in again');
  return granted;
}

/** Drops expired tokens and codes, and apps nobody approved. */
export async function cleanupAgentRecords(): Promise<number> {
  const { data, error } = await createServiceRoleClient().rpc('clean_agent_records');
  if (error) throw error;
  return data;
}
