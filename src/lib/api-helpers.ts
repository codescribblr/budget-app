import { NextResponse } from 'next/server';
import { getActiveAccountId, userHasAccountWriteAccess, getAccountById } from './account-context';
import { getAuthenticatedUser } from './supabase-queries';

/**
 * Check if user has write access to the active account
 * Returns a NextResponse with error if access is denied, or null if access is granted
 */
export async function checkWriteAccess(): Promise<NextResponse | null> {
  const accountId = await getActiveAccountId();
  if (!accountId) {
    return NextResponse.json(
      { error: 'No budget is open. Choose a budget first.' },
      { status: 400 }
    );
  }

  const hasWriteAccess = await userHasAccountWriteAccess(accountId);
  if (!hasWriteAccess) {
    return NextResponse.json(
      { error: 'Unauthorized: You do not have permission to modify data. Viewers can only view data.' },
      { status: 403 }
    );
  }

  return null;
}

/**
 * Check if user is the owner of the active account
 * Returns a NextResponse with error if not owner, or null if owner
 */
export async function checkOwnerAccess(): Promise<NextResponse | null> {
  const { user } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  
  if (!accountId) {
    return NextResponse.json(
      { error: 'No budget is open. Choose a budget first.' },
      { status: 400 }
    );
  }

  const account = await getAccountById(accountId);
  if (!account) {
    return NextResponse.json(
      { error: 'Budget not found' },
      { status: 404 }
    );
  }

  if (account.owner_id !== user.id) {
    return NextResponse.json(
      { error: 'Unauthorized: Only budget owners can do this.' },
      { status: 403 }
    );
  }

  return null;
}

const linked = { accounts: 'account', credit_cards: 'card', non_cash_assets: 'asset' } as const;

/**
 * Refuses anything that isn't in the open budget. A page that was already open can still list an account that moved to
 * another budget since, and a record that's filed under that one would tie the two budgets together.
 */
export async function checkInBudget(picked: Partial<Record<keyof typeof linked, unknown[]>>): Promise<NextResponse | null> {
  const { supabase } = await getAuthenticatedUser();
  const accountId = await getActiveAccountId();
  for (const table of Object.keys(linked) as (keyof typeof linked)[]) {
    const ids = [...new Set((picked[table] ?? []).filter(Boolean).map(Number))];
    if (!ids.length) continue;
    const { data, error } = await supabase.from(table).select('id').eq('account_id', accountId).in('id', ids.filter(Number.isSafeInteger));
    if (error) throw error;
    if (data.length < ids.length) {
      return NextResponse.json({ error: `That ${linked[table]} isn’t in this budget anymore. Reload the page and pick again.` }, { status: 409 });
    }
  }
  return null;
}
