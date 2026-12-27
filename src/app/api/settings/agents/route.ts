import { NextResponse } from 'next/server';
import { getActiveAccountId } from '@/lib/account-context';
import { checkOwnerAccess } from '@/lib/api-helpers';
import { createServiceRoleClient } from '@/lib/supabase/server';

/** AI agents connected to the active budget. Disconnect one through DELETE /api/settings/api-keys/[id]. */
export async function GET() {
  try {
    const ownerCheck = await checkOwnerAccess();
    if (ownerCheck) return ownerCheck;
    const accountId = await getActiveAccountId();
    const { data, error } = await createServiceRoleClient()
      .from('api_keys')
      .select('id,name,created_at,last_used_at,client:agent_clients!inner(redirect_uris)')
      .eq('budget_account_id', accountId!)
      .is('revoked_at', null)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return NextResponse.json({
      connections: data.map(({ client, ...connection }) => ({
        ...connection,
        host: new URL((client as unknown as { redirect_uris: string[] }).redirect_uris[0]).hostname,
      })),
    });
  } catch (error) {
    if ((error as Error).message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Error listing AI agents:', error);
    return NextResponse.json({ error: 'Failed to load AI agents' }, { status: 500 });
  }
}
