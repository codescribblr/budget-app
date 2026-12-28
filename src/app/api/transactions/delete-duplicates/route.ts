import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { checkWriteAccess } from '@/lib/api-helpers';
import { getActiveAccountId } from '@/lib/account-context';
import { deleteTransaction } from '@/lib/save-transaction';

export async function POST(request: Request) {
  try {
    const accessCheck = await checkWriteAccess();
    if (accessCheck) return accessCheck;

    const { transactionIds } = await request.json();

    if (!Array.isArray(transactionIds) || transactionIds.length === 0) {
      return NextResponse.json({ error: 'No transaction IDs provided' }, { status: 400 });
    }

    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No active account. Please select an account first.' }, { status: 400 });
    }

    // Oldest first, so the balance history reads in order.
    const { data: transactions, error: fetchError } = await supabase
      .from('transactions')
      .select('id')
      .in('id', transactionIds)
      .eq('budget_account_id', accountId)
      .order('date')
      .order('id');

    if (fetchError || !transactions || transactions.length === 0) {
      return NextResponse.json({ error: 'Failed to fetch transactions or unauthorized' }, { status: 400 });
    }

    // Each one goes together with its money, or stays. The record of its import stays too, so it can't come in again.
    let deleted = 0;
    for (const { id } of transactions) {
      try {
        if (await deleteTransaction(id)) deleted++;
      } catch (error) {
        console.error(`Error deleting transaction ${id}:`, error);
      }
    }

    return NextResponse.json({ success: true, deleted });
  } catch (error: any) {
    console.error('Error deleting duplicate transactions:', error);
    return NextResponse.json({ error: 'Failed to delete transactions' }, { status: 500 });
  }
}
