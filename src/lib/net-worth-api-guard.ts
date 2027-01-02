import { NextResponse } from 'next/server';
import { getActiveAccountId } from '@/lib/account-context';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getUserSubscription, isPremiumUser } from '@/lib/subscription-utils';

/**
 * Net worth APIs are tied to Retirement Planning (premium). Returns an error response or null if OK.
 */
export async function requireRetirementPlanningNetWorthAccess(): Promise<NextResponse | null> {
  let session;
  try {
    session = await getAuthenticatedUser();
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const accountId = await getActiveAccountId();
  if (!accountId) {
    return NextResponse.json(
      { error: 'No budget is open. Choose a budget first.' },
      { status: 400 }
    );
  }

  // Both checks refer to this same verified budget. No financial data is read until both pass.
  const [subscription, flag] = await Promise.all([
    getUserSubscription(accountId),
    session.supabase.from('user_feature_flags').select('enabled')
      .eq('account_id', accountId).eq('feature_name', 'retirement_planning').maybeSingle(),
  ]);
  if (!isPremiumUser(subscription)) {
    return NextResponse.json(
      { error: 'Premium subscription required.', code: 'PREMIUM_REQUIRED' },
      { status: 403 }
    );
  }

  if (flag.error) throw flag.error;
  if (!flag.data?.enabled) {
    return NextResponse.json(
      { error: 'Retirement Planning isn’t turned on for this budget.', code: 'FEATURE_DISABLED' },
      { status: 403 }
    );
  }

  return null;
}
