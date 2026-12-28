import { NextResponse } from 'next/server';
import { getActiveAccountId } from '@/lib/account-context';
import { systemOf } from '@/lib/recurring-charges/store';
import { createClient, createServiceRoleClient } from '@/lib/supabase/server';

/**
 * GET /api/notifications/types
 * Get all notification types
 */
export async function GET() {
  try {
    const supabase = await createClient();
    const { data: notificationTypes, error } = await supabase
      .from('notification_types')
      .select('*')
      .order('category', { ascending: true })
      .order('name', { ascending: true });

    if (error) throw error;

    // A budget has the old recurring alerts or the new ones, never both.
    const budgetId = await getActiveAccountId();
    const moved = budgetId && (await systemOf(createServiceRoleClient(), budgetId)) === 'new';
    const unused = moved ? 'recurring_transactions' : 'recurring_charges';
    return NextResponse.json({ notificationTypes: (notificationTypes || []).filter((type) => type.category !== unused) });
  } catch (error: any) {
    console.error('Error fetching notification types:', error);
    return NextResponse.json(
      { error: 'Failed to fetch notification types' },
      { status: 500 }
    );
  }
}




