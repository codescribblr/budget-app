import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { budgetLimit, deletedBudgets } from '@/lib/budgets';
import { budgetsWithCounting } from '@/lib/what-counts';

/** What Manage budgets needs on top of the list: how many this person can own, what can be brought back, and what counts for them. */
export async function GET() {
  try {
    const { user } = await getAuthenticatedUser();
    const [limit, deleted, budgets] = await Promise.all([budgetLimit(user.id), deletedBudgets(user.id), budgetsWithCounting()]);
    const counting = Object.fromEntries(budgets.map(({ accountId, netWorth, retirement }) => [accountId, { netWorth, retirement }]));
    return NextResponse.json({ limit, deleted, counting });
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Error loading budget limits:', error);
    return NextResponse.json({ error: 'Couldn’t load your budgets' }, { status: 500 });
  }
}
