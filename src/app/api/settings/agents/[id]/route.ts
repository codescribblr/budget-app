import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getActiveAccountId } from '@/lib/account-context';
import { checkOwnerAccess } from '@/lib/api-helpers';
import { presetPermissions } from '@/lib/external-api/scopes';
import { createServiceRoleClient } from '@/lib/supabase/server';

const schema = z.object({ canWrite: z.boolean() });

/** Switches one connected agent between read-only and read and write. It applies to the agent's next request. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ownerCheck = await checkOwnerAccess();
    if (ownerCheck) return ownerCheck;
    const accountId = await getActiveAccountId();
    const id = z.uuid().safeParse((await params).id);
    const body = schema.safeParse(await request.json().catch(() => null));
    if (!id.success || !body.success) return NextResponse.json({ error: 'Choose what this agent can do.' }, { status: 400 });
    const { data, error } = await createServiceRoleClient()
      .from('api_keys')
      .update({
        permissions: presetPermissions(body.data.canWrite ? 'read_write_assistant' : 'read_only_assistant'),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id.data)
      .eq('budget_account_id', accountId!)
      .not('agent_client_id', 'is', null)
      .is('revoked_at', null)
      .select('id');
    if (error) throw error;
    if (!data.length) return NextResponse.json({ error: 'This agent is no longer connected.' }, { status: 404 });
    return NextResponse.json({ can_write: body.data.canWrite });
  } catch (error) {
    if ((error as Error).message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Error changing what an AI agent can do:', error);
    return NextResponse.json({ error: 'Failed to change this agent' }, { status: 500 });
  }
}
