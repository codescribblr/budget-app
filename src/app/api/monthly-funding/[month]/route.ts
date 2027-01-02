import { NextRequest, NextResponse } from 'next/server';
import { monthlyFunding, readFundingCategories, readMonthlyFunding } from '@/lib/budget/monthly-funding';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';

/**
 * GET /api/monthly-funding/[month]
 * Get funding status for all categories for a specific month
 * Month format: YYYY-MM-DD (first day of month, e.g., '2025-11-01')
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ month: string }> }
) {
  try {
    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    const { month } = await params;

    // Validate month format (YYYY-MM-DD)
    const monthDate = new Date(month);
    if (isNaN(monthDate.getTime())) {
      return NextResponse.json(
        { error: 'Invalid month format. Use YYYY-MM-DD' },
        { status: 400 }
      );
    }

    const [categories, records] = await Promise.all([
      readFundingCategories(supabase, accountId),
      readMonthlyFunding(supabase, accountId, month),
    ]);
    return NextResponse.json(monthlyFunding(month, categories, records));
  } catch (error: any) {
    console.error('Error in GET /api/monthly-funding/[month]:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}


