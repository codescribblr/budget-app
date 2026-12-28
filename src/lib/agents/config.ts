import { publicRequestUrl } from '@/lib/deployment/request-url';

/** What an agent can be allowed to do. The owner decides, whatever an app asks for. */
export const READ_SCOPE = 'budget:read';
export const WRITE_SCOPE = 'budget:write';

/**
 * What an app may ask for when a person signs in. Every connection stays signed
 * in, but ChatGPT only counts on that when `offline_access` is listed.
 */
export const SIGN_IN_SCOPES = [READ_SCOPE, WRITE_SCOPE, 'offline_access'];

/** This site's address as agents see it, which is also the sign-in issuer. */
export const agentOrigin = (request: { url: string }) => publicRequestUrl(request).origin;
export const agentAddress = (origin: string) => `${origin}/mcp`;
export const resourceMetadataUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource/mcp`;

const publicJson = {
  'Access-Control-Allow-Origin': '*',
  'Cache-Control': 'public, max-age=300',
};

export const resourceMetadata = (origin: string) =>
  Response.json(
    {
      resource: agentAddress(origin),
      authorization_servers: [origin],
      scopes_supported: [READ_SCOPE, WRITE_SCOPE],
      bearer_methods_supported: ['header'],
      resource_name: 'Jarback budget',
    },
    { headers: publicJson }
  );

export const signInMetadata = (origin: string) =>
  Response.json(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      scopes_supported: SIGN_IN_SCOPES,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      authorization_response_iss_parameter_supported: true,
    },
    { headers: publicJson }
  );
