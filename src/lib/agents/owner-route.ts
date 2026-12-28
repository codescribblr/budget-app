import { NextResponse } from 'next/server';
import { getActiveAccountId } from '@/lib/account-context';
import { checkOwnerAccess } from '@/lib/api-helpers';
import { PremiumRequiredError } from '@/lib/subscription-utils';
import { getAuthenticatedUser } from '@/lib/supabase-queries';

/** Runs one of the AI agents settings routes for the owner of the active budget. `problem` is what to say if it fails. */
export async function forBudgetOwner(problem: string, run: (budgetId: number, userId: string) => Promise<Response>): Promise<Response> {
  try {
    const ownerCheck = await checkOwnerAccess();
    if (ownerCheck) return ownerCheck;
    const { user } = await getAuthenticatedUser();
    return await run((await getActiveAccountId())!, user.id);
  } catch (error) {
    if ((error as Error).message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (error instanceof PremiumRequiredError) {
      return NextResponse.json({ error: 'This budget needs Premium to connect an AI agent.' }, { status: 403 });
    }
    console.error(`${problem}:`, error);
    return NextResponse.json({ error: problem }, { status: 500 });
  }
}
