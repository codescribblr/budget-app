import { answerOAuth } from '@/lib/agents/http';
import { authenticateClient, revokeToken } from '@/lib/agents/oauth';

/** Lets an AI app end its own connection. An unknown token still answers 200, as the standard asks. */
export const POST = (request: Request) =>
  answerOAuth(async () => {
    const form = new URLSearchParams(await request.text());
    await revokeToken(await authenticateClient(request.headers.get('authorization'), form), form.get('token') ?? '');
    return null;
  });
