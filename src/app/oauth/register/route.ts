import { answerOAuth, limitRegistrations } from '@/lib/agents/http';
import { registerClient } from '@/lib/agents/oauth';

/** An AI app introduces itself here. This grants nothing until a budget owner approves it. */
export const POST = (request: Request) =>
  answerOAuth(async () => {
    limitRegistrations(request);
    return registerClient(await request.json().catch(() => null));
  }, 201);
