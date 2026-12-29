import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getOwnSubscription } from '@/lib/subscription-utils';
import { getStripe } from '@/lib/stripe';

/** Opens the signed-in person's own billing page, whichever budget they have open. */
export async function POST(request: Request) {
  try {
    const { user } = await getAuthenticatedUser();
    const { returnUrl } = await request.json();

    const plan = await getOwnSubscription(user.id);
    if (!plan?.stripe_customer_id) {
      return NextResponse.json({ error: 'No subscription found' }, { status: 404 });
    }

    const session = await getStripe().billingPortal.sessions.create({
      customer: plan.stripe_customer_id,
      return_url: returnUrl || `${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/settings/subscription`,
    });

    return NextResponse.json({ url: session.url });
  } catch (error: any) {
    console.error('Error creating portal session:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to create portal session' },
      { status: 500 }
    );
  }
}
