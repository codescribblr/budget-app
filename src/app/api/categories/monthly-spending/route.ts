import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { computeMonthlySpendingByCategory } from '@/lib/budget/monthly-spending';

const MONTH_PARAM = /^(\d{4})-(\d{2})$/;

function parseRequestedMonth(monthParam: string | null): { year: number; month: number } | null {
  if (!monthParam) return null;
  const m = MONTH_PARAM.exec(monthParam.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return { year, month };
}

/**
 * GET /api/categories/monthly-spending
 * Returns spending per category for a month. Defaults to the current calendar month.
 * Optional query: month=YYYY-MM
 */
export async function GET(request: Request) {
  try {
    const { supabase } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const monthRaw = searchParams.get('month');
    const requested = parseRequestedMonth(monthRaw);
    if (monthRaw !== null && monthRaw !== '' && !requested) {
      return NextResponse.json({ error: 'Invalid month (use YYYY-MM)' }, { status: 400 });
    }

    let year: number;
    let monthIndex0: number; // 0–11

    if (requested) {
      year = requested.year;
      monthIndex0 = requested.month - 1;
    } else {
      const now = new Date();
      year = now.getFullYear();
      monthIndex0 = now.getMonth();
    }

    return NextResponse.json(
      await computeMonthlySpendingByCategory(supabase, accountId, year, monthIndex0),
    );
  } catch (error) {
    console.error('Error in monthly-spending:', error);
    return NextResponse.json(
      { error: 'Failed to calculate monthly spending' },
      { status: 500 }
    );
  }
}


