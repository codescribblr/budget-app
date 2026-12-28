import { NextResponse } from 'next/server';
import { getActiveAccountId } from '@/lib/account-context';
import { checkOwnerAccess } from '@/lib/api-helpers';
import { canWrite } from '@/lib/external-api/scopes';
import { createServiceRoleClient } from '@/lib/supabase/server';

/** AI agents connected to the active budget. Change one at ./[id]. Disconnect one through DELETE /api/settings/api-keys/[id]. */
export async function GET() {
  try {
    const ownerCheck = await checkOwnerAccess();
    if (ownerCheck) return ownerCheck;
    const accountId = await getActiveAccountId();
    const { data, error } = await createServiceRoleClient()
      .from('api_keys')
      .select('id,name,host:agent_host,created_at,last_used_at,permissions')
      .eq('budget_account_id', accountId!)
      .not('agent_client_id', 'is', null)
      .is('revoked_at', null)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return NextResponse.json({ connections: data.map(({ permissions, ...item }) => ({ ...item, can_write: canWrite(permissions) })) });
  } catch (error) {
    if ((error as Error).message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Error listing AI agents:', error);
    return NextResponse.json({ error: 'Failed to load AI agents' }, { status: 500 });
  }
}
