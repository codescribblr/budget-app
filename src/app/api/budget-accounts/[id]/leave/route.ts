import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getUserAccounts } from '@/lib/account-context';
import { budgetProblem, createBudget } from '@/lib/budgets';

/**
 * Leaves a budget somebody shared. When it was the person's only one, they get an empty budget of
 * their own first, so they're never left with nothing to open.
 */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const id = Number((await params).id);
    const budgets = await getUserAccounts();
    const leaving = budgets.find((budget) => budget.accountId === id);
    if (!leaving) return NextResponse.json({ error: 'You’re not a member of this budget' }, { status: 404 });
    if (leaving.isOwner) return NextResponse.json({ error: 'You can’t leave a budget you own' }, { status: 400 });

    let next = budgets.find((budget) => budget.accountId !== id)?.accountId;
    if (next === undefined) {
      const made = await createBudget(user.id, 'My Budget');
      if ('problem' in made) return budgetProblem(made.problem);
      next = made.id;
    }

    const { error } = await supabase.from('account_users').delete().eq('account_id', id).eq('user_id', user.id);
    if (error) throw error;
    return NextResponse.json({ success: true, nextAccountId: next });
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Error leaving budget account:', error);
    return NextResponse.json({ error: 'Couldn’t leave the budget' }, { status: 500 });
  }
}
