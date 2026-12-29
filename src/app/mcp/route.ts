import { bearerAuthChallengeResponse, OAuthError, OAuthErrorCode } from '@modelcontextprotocol/server';
import { agentOrigin, resourceMetadataUrl } from '@/lib/agents/config';
import { authenticateAgentKey } from '@/lib/agents/keys';
import { ACCESS_TOKEN_PREFIX, authenticateAccessToken } from '@/lib/agents/oauth';
import { serveAgent } from '@/lib/agents/server';
import { authenticateApiKeyRequest } from '@/lib/external-api/auth';
import { externalApiErrorResponse } from '@/lib/external-api/errors';
import { AGENT_KEY_PREFIX, extractBearerToken } from '@/lib/external-api/key-crypto';
import { InvalidApiKeyError } from '@/lib/external-api/scopes';

export const dynamic = 'force-dynamic';

/** Where AI agents read a budget. Takes a signed-in agent's token, an agent's key or an API key, which opens one budget. */
async function handle(request: Request): Promise<Response> {
  try {
    const authorization = request.headers.get('authorization');
    const token = extractBearerToken(authorization);
    const granted = token?.startsWith(ACCESS_TOKEN_PREFIX)
      ? await authenticateAccessToken(token)
      : token?.startsWith(AGENT_KEY_PREFIX)
      ? await authenticateAgentKey(token)
      : { context: await authenticateApiKeyRequest(authorization), budgets: [] };
    return await serveAgent(request, {
      ...granted,
      ipAddress: request.headers.get('x-forwarded-for') ?? request.headers.get('x-real-ip'),
      userAgent: request.headers.get('user-agent'),
    });
  } catch (error) {
    if (!(error instanceof InvalidApiKeyError)) return externalApiErrorResponse(error);
    // Tells the agent where a person can sign in.
    return bearerAuthChallengeResponse(new OAuthError(OAuthErrorCode.InvalidToken, error.message), {
      resourceMetadataUrl: resourceMetadataUrl(agentOrigin(request)),
    });
  }
}

export { handle as GET, handle as POST, handle as DELETE };
