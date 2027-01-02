import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { defaultBudgetId, getActiveAccountId, getUserAccounts, tabBudgetUnavailable } from '@/lib/account-context';
import { isAdmin } from '@/lib/admin';
import { isBudgetColor } from '@/lib/budget-colors';
import { budgetName, budgetProblem, createBudget } from '@/lib/budgets';

/** Every budget this person can open, which one this request is for, and which opens first. */
export async function GET() {
  try {
    const { user } = await getAuthenticatedUser();
    const [accounts, activeAccountId, defaultAccountId, admin] = await Promise.all([
      getUserAccounts(), getActiveAccountId(), defaultBudgetId(), isAdmin(),
    ]);
    return NextResponse.json({
      userId: user.id,
      accounts,
      activeAccountId,
      defaultAccountId,
      hasOwnAccount: accounts.some((account) => account.isOwner),
      isAdmin: admin,
      tabBudgetUnavailable: await tabBudgetUnavailable(activeAccountId),
    });
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Error fetching budget accounts:', error);
    return NextResponse.json({ error: 'Couldn’t load your budgets' }, { status: 500 });
  }
}

/** Makes a budget. The body is { name, color?, copyFrom?, skipSetup? }. */
export async function POST(request: NextRequest) {
  try {
    const { user } = await getAuthenticatedUser();
    const { name: typed, color, copyFrom, skipSetup } = await request.json();
    const name = budgetName(typed);
    if (!name) return NextResponse.json({ error: 'Enter a budget name of up to 60 characters' }, { status: 400 });
    if ((color !== undefined && !isBudgetColor(color)) || (copyFrom !== undefined && !Number.isSafeInteger(copyFrom)))
      return NextResponse.json({ error: 'We couldn’t read that. Reload and try again.' }, { status: 400 });

    const made = await createBudget(user.id, name, { color, copyFrom, skipSetup: skipSetup === true });
    if ('problem' in made) return budgetProblem(made.problem);
    return NextResponse.json({ account: { id: made.id, name } }, { status: 201 });
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Error creating budget account:', error);
    return NextResponse.json({ error: 'Couldn’t create the budget' }, { status: 500 });
  }
}
