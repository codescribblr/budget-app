import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { budgetProblem, restoreBudget } from '@/lib/budgets';

/** Brings back a budget its owner deleted in the last 30 days. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await getAuthenticatedUser();
    const id = Number((await params).id);
    if (!Number.isSafeInteger(id)) return budgetProblem('gone');
    const back = await restoreBudget(user.id, id);
    return 'problem' in back ? budgetProblem(back.problem) : NextResponse.json({ account: back });
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Error restoring a budget:', error);
    return NextResponse.json({ error: 'Couldn’t bring the budget back' }, { status: 500 });
  }
}
