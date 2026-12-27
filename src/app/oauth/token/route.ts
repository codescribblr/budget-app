import { agentOrigin } from '@/lib/agents/config';
import { answerOAuth } from '@/lib/agents/http';
import { authenticateClient, grantTokens } from '@/lib/agents/oauth';

export const POST = (request: Request) =>
  answerOAuth(async () => {
    const form = new URLSearchParams(await request.text());
    const client = await authenticateClient(request.headers.get('authorization'), form);
    return grantTokens(client, form, agentOrigin(request));
  });
