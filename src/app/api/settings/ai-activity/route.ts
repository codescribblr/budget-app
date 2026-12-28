import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getActiveAccountId } from '@/lib/account-context';
import { readActions, readApps } from '@/lib/agents/history';
import { checkOwnerAccess } from '@/lib/api-helpers';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { createServiceRoleClient } from '@/lib/supabase/server';

const schema = z.object({
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  app: z.uuid().optional(),
  search: z.string().max(200).optional(),
  attempts: z.literal('all').optional(),
});

/** What AI apps and API keys changed in the current budget, newest first. */
export async function GET(request: Request) {
  try {
    const ownerCheck = await checkOwnerAccess();
    if (ownerCheck) return ownerCheck;
    const input = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!input.success) return NextResponse.json({ error: 'Check the filters and try again.' }, { status: 400 });
    const { user } = await getAuthenticatedUser();
    const budgetId = (await getActiveAccountId())!;
    const db = createServiceRoleClient();
    const [{ actions, more }, apps] = await Promise.all([
      readActions(db, budgetId, {
        limit: 25,
        offset: input.data.offset,
        connection: input.data.app,
        search: input.data.search,
        attempts: input.data.attempts === 'all',
        viewer: user.id,
      }),
      readApps(db, budgetId),
    ]);
    return NextResponse.json({ actions, more, apps });
  } catch (error) {
    if ((error as Error).message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Error reading AI activity:', error);
    return NextResponse.json({ error: 'Failed to load AI activity' }, { status: 500 });
  }
}
