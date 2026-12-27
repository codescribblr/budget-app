import { agentOrigin, resourceMetadata } from '@/lib/agents/config';

export const dynamic = 'force-dynamic';
export const GET = (request: Request) => resourceMetadata(agentOrigin(request));
