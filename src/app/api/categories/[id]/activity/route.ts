import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';

/**
 * GET /api/categories/[id]/activity
 * Lightweight per-category activity summary for management UI.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const categoryId = parseInt(id, 10);
    if (isNaN(categoryId)) {
      return NextResponse.json({ error: 'Invalid category ID' }, { status: 400 });
    }

    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    // Current month range (YYYY-MM-DD)
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const startDate = `${year}-${month}-01`;
    const lastDay = new Date(year, now.getMonth() + 1, 0).getDate();
    const endDate = `${year}-${month}-${String(lastDay).padStart(2, '0')}`;

    // Count parent transactions, so two splits on the same envelope count once.
    // A head-only exact count also covers months beyond the row limit.
    const [
      { data: lastAuditRecord, error: lastAuditError },
      { count, error: countError },
    ] = await Promise.all([
      supabase.from('category_balance_audit')
        .select('created_at, transaction_id, metadata')
        .eq('category_id', categoryId)
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from('transactions')
        .select('id, transaction_splits!inner(category_id)', { count: 'exact', head: true })
        .eq('transaction_splits.category_id', categoryId)
        .eq('budget_account_id', accountId)
        .gte('date', startDate)
        .lte('date', endDate),
    ]);
    if (countError) throw countError;
    if (count == null) throw new Error('Transaction count unavailable');

    if (lastAuditError) {
      console.error('Error fetching last audit record:', lastAuditError);
      // Fall back to transaction-based lookup if audit log fails
    }

    // Determine last activity date from audit log
    let lastTransactionDate: string | null = null;
    if (lastAuditRecord) {
      // Prefer transaction_date from metadata if available (for proper chronological ordering)
      // Otherwise use created_at
      if (lastAuditRecord.metadata?.transaction_date) {
        lastTransactionDate = lastAuditRecord.metadata.transaction_date;
      } else if (lastAuditRecord.transaction_id) {
        // If it's a transaction-based change, get the transaction date
        const { data: transaction } = await supabase
          .from('transactions')
          .select('date')
          .eq('id', lastAuditRecord.transaction_id)
          .eq('budget_account_id', accountId)
          .single();
        
        if (transaction) {
          lastTransactionDate = transaction.date;
        } else {
          // Fallback to created_at if transaction not found
          lastTransactionDate = lastAuditRecord.created_at.split('T')[0];
        }
      } else {
        // For non-transaction changes (manual edits, allocations, etc.), use created_at date
        lastTransactionDate = lastAuditRecord.created_at.split('T')[0];
      }
    } else {
      // Fallback: If no audit records exist, use transaction-based lookup
      const { data: lastSplit, error: lastError } = await supabase
        .from('transaction_splits')
        .select('transactions!inner(date, budget_account_id)')
        .eq('category_id', categoryId)
        .eq('transactions.budget_account_id', accountId)
        .order('date', { ascending: false, referencedTable: 'transactions' })
        .limit(1)
        .maybeSingle();

      if (!lastError && lastSplit) {
        lastTransactionDate = (lastSplit as any)?.transactions?.date ?? null;
      }
    }

    return NextResponse.json({
      lastTransactionDate,
      monthTransactionCount: count,
    });
  } catch (error: any) {
    console.error('Error fetching category activity:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json({ error: 'Failed to fetch category activity' }, { status: 500 });
  }
}


