import { NextResponse } from 'next/server';
import { spendingForRange } from '@/lib/budget/monthly-spending';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';

/**
 * GET /api/categories/ytd-spending
 * Returns year-to-date spending for each category (from Jan 1 to today, inclusive)
 * 
 * Date range: January 1 of current calendar year through today (inclusive)
 * Calculation: Sums all transaction splits where:
 *   - Expenses: add amount to category spending
 *   - Income: subtract amount from category spending (for refunds, etc.)
 */
export async function GET() {
  try {
    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    // Get year-to-date date range (from Jan 1 to today, inclusive)
    const now = new Date();
    const year = now.getFullYear();
    const startDate = `${year}-01-01`;
    // Use end of today to ensure we include today's transactions
    const endDate = `${year}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    return NextResponse.json(
      await spendingForRange(supabase, accountId, startDate, endDate, null),
    );
  } catch (error) {
    console.error('Error in ytd-spending:', error);
    return NextResponse.json(
      { error: 'Failed to calculate YTD spending' },
      { status: 500 }
    );
  }
}


