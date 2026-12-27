import { OAuthError, OAuthErrorCode } from '@modelcontextprotocol/server';

const noStore = { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };

/** Runs one sign-in endpoint and answers in the shape the OAuth standard sets. */
export async function answerOAuth(run: () => Promise<object | null>, status = 200): Promise<Response> {
  try {
    const body = await run();
    return body ? Response.json(body, { status, headers: noStore }) : new Response(null, { status, headers: noStore });
  } catch (error) {
    if (error instanceof OAuthError) {
      const status = { [OAuthErrorCode.InvalidClient]: 401, [OAuthErrorCode.TooManyRequests]: 429 }[error.code as string] ?? 400;
      return Response.json(error.toResponseObject(), { status, headers: noStore });
    }
    console.error('Agent sign-in error:', error);
    return Response.json({ error: 'server_error', error_description: 'Try again in a minute.' }, { status: 500, headers: noStore });
  }
}

const HOUR = 3_600_000;
// An AI company registers for all of its users from a few addresses.
const REGISTRATIONS_PER_ADDRESS = 300;
const REGISTRATIONS_IN_ALL = 2000;
const seen = new Map<string, { count: number; resets: number }>();

/** Anyone may register an app, so cap how many rows can be added in an hour. */
export function limitRegistrations(request: Request, now = Date.now()) {
  for (const [key, entry] of seen) if (entry.resets <= now) seen.delete(key);
  const from =
    request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
  for (const [key, limit] of [[from, REGISTRATIONS_PER_ADDRESS], ['all', REGISTRATIONS_IN_ALL]] as const) {
    const entry = seen.get(key) ?? { count: 0, resets: now + HOUR };
    if (entry.count >= limit) {
      throw new OAuthError(OAuthErrorCode.TooManyRequests, 'Too many new apps right now. Try again in an hour.');
    }
    entry.count += 1;
    seen.set(key, entry);
  }
}
