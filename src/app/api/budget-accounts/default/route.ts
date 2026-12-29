import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { userHasAccountAccess } from '@/lib/account-context';

/** Chooses the budget that opens after signing in, and on a new device. */
export async function PUT(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const { accountId } = await request.json();
    if (!Number.isSafeInteger(accountId) || !(await userHasAccountAccess(accountId)))
      return NextResponse.json({ error: 'You don’t have access to this budget' }, { status: 403 });

    const { error } = await supabase
      .from('user_profiles')
      .upsert({ user_id: user.id, default_budget_id: accountId, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) throw error;
    return NextResponse.json({ success: true, defaultAccountId: accountId });
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Error choosing a default budget:', error);
    return NextResponse.json({ error: 'Couldn’t change your default budget' }, { status: 500 });
  }
}
