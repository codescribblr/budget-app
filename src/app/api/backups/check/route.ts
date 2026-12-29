import { NextRequest, NextResponse } from 'next/server';
import { getActiveAccountId } from '@/lib/account-context';
import { checkRestore } from '@/lib/moved-elsewhere';
import { readFacts } from '@/lib/restore-check';
import { getAuthenticatedUser } from '@/lib/supabase-queries';

/** What restoring a file here would bring back twice or lose. The page sends what's in the file, not the file. */
export async function POST(request: NextRequest) {
  try {
    const { user } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    const facts = readFacts(await request.json().catch(() => null));
    if (!facts) return NextResponse.json({ error: 'That isn’t a backup' }, { status: 400 });
    return NextResponse.json(await checkRestore(accountId, user.id, facts));
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Error checking a backup file:', error);
    return NextResponse.json({ error: 'We couldn’t check this file. Please try again.' }, { status: 500 });
  }
}
