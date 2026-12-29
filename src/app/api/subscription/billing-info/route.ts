import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getOwnSubscription } from '@/lib/subscription-utils';
import { getSubscriptionBillingInfo, formatBillingDescription } from '@/lib/subscription-price-utils';

/**
 * GET /api/subscription/billing-info
 * Get billing information for the current user's subscription
 */
export async function GET() {
  try {
    const { user } = await getAuthenticatedUser();
    const subscription = await getOwnSubscription(user.id);
    const billingInfo = await getSubscriptionBillingInfo(subscription);

    if (!billingInfo) {
      return NextResponse.json({
        billingDescription: '$100/year', // Default fallback
        amount: 100,
        interval: 'year',
      });
    }

    return NextResponse.json({
      billingDescription: formatBillingDescription(billingInfo),
      amount: billingInfo.amount,
      interval: billingInfo.interval,
      currency: billingInfo.currency,
      formattedAmount: billingInfo.formattedAmount,
    });
  } catch (error: any) {
    console.error('Error fetching billing info:', error);
    return NextResponse.json(
      { error: 'Failed to fetch billing info' },
      { status: 500 }
    );
  }
}
