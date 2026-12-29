import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { forgetBudget, rememberBudget, userHasAccountAccess } from '@/lib/account-context';

/** Opens another budget on this device. */
export async function POST(request: NextRequest) {
  try {
    await getAuthenticatedUser();
    const { accountId } = await request.json();

    if (!accountId || typeof accountId !== 'number') {
      return NextResponse.json({ error: 'Budget ID is required' }, { status: 400 });
    }
    if (!(await userHasAccountAccess(accountId))) {
      return NextResponse.json({ error: 'Unauthorized: You don’t have access to this budget' }, { status: 403 });
    }

    await rememberBudget(accountId);
    return NextResponse.json({ success: true, accountId });
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Error switching budget account:', error);
    return NextResponse.json({ error: 'Couldn’t switch budgets' }, { status: 500 });
  }
}

/** Signing out forgets which budget was open here, so the default opens next time. */
export async function DELETE() {
  await forgetBudget();
  return NextResponse.json({ success: true });
}
