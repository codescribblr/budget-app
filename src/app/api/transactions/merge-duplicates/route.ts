import { NextResponse } from 'next/server';
import { getAuthenticatedUser, getTransactionById } from '@/lib/supabase-queries';
import { checkWriteAccess } from '@/lib/api-helpers';
import { getActiveAccountId } from '@/lib/account-context';
import { transactionRefusal } from '@/lib/guarded-transaction-route';

export async function POST(request: Request) {
  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const { baseTransactionId, transactionsToMerge, mergeData } = await request.json();

    if (!baseTransactionId || !Array.isArray(transactionsToMerge) || !Array.isArray(mergeData?.splits) || mergeData.splits.length === 0) {
      return NextResponse.json({ error: 'Invalid request data' }, { status: 400 });
    }

    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No active account. Please select an account first.' }, { status: 400 });
    }

    // Removes the others, saves the one that stays and moves the money together (migration 186).
    const { error } = await supabase.rpc('merge_transactions', {
      p_budget: accountId,
      p_keep: baseTransactionId,
      p_others: transactionsToMerge,
      p_patch: {
        date: mergeData.date,
        description: mergeData.description,
        merchant_group_id: mergeData.merchant_group_id || null,
        is_historical: mergeData.is_historical,
        transaction_type: mergeData.transaction_type,
        splits: mergeData.splits.map(({ category_id, amount }: { category_id: number; amount: number }) => ({ category_id, amount })),
      },
    });
    if (error?.code === '42501') {
      return NextResponse.json({ error: 'You no longer have edit access.' }, { status: 403 });
    }
    const refusal = error && transactionRefusal(error);
    if (refusal) return NextResponse.json({ error: refusal }, { status: 400 });
    if (error) throw error;

    return NextResponse.json({ success: true, transaction: await getTransactionById(baseTransactionId) });
  } catch (error: any) {
    console.error('Error merging transactions:', error);
    return NextResponse.json({ error: 'Failed to merge transactions' }, { status: 500 });
  }
}
