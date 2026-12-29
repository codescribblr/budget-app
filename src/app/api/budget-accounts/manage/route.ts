import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { budgetLimit, deletedBudgets } from '@/lib/budgets';

/** What Manage budgets needs on top of the list: how many this person can own, and what can be brought back. */
export async function GET() {
  try {
    const { user } = await getAuthenticatedUser();
    const [limit, deleted] = await Promise.all([budgetLimit(user.id), deletedBudgets(user.id)]);
    return NextResponse.json({ limit, deleted });
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Error loading budget limits:', error);
    return NextResponse.json({ error: 'Couldn’t load your budgets' }, { status: 500 });
  }
}
