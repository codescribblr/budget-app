import { agentOrigin, signInMetadata } from '@/lib/agents/config';

export const dynamic = 'force-dynamic';
export const GET = (request: Request) => signInMetadata(agentOrigin(request));
