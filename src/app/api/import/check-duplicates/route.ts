import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { findSavedDuplicates, type CheckedTransaction } from '@/lib/import/saved-duplicates';

export async function POST(request: Request) {
  try {
    const { hashes, transactions, batchId } = await request.json() as {
      hashes?: string[];
      transactions?: CheckedTransaction[];
      batchId?: string;
    };

    const { supabase, user } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();

    if (!accountId) {
      return NextResponse.json({ error: 'No active account' }, { status: 400 });
    }
    if (!transactions || !Array.isArray(transactions) || transactions.length === 0) {
      return NextResponse.json({ duplicates: [] });
    }

    const duplicates = await findSavedDuplicates(supabase, accountId, transactions, {
      hashes: Array.isArray(hashes) ? hashes : [],
      userId: user.id,
    });

    if (batchId) {
      try {
        const { markTaskCompleteForBatchServer } = await import('@/lib/processing-tasks-server');
        await markTaskCompleteForBatchServer(batchId, 'duplicate_detection');
      } catch (error) {
        console.warn('Failed to mark duplicate_detection complete:', error);
      }
    }

    return NextResponse.json({ duplicates: Array.from(duplicates) });
  } catch (error: any) {
    console.error('Error checking duplicates:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json(
      { error: 'Failed to check duplicates' },
      { status: 500 }
    );
  }
}
