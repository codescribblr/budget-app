import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getOrCreateStripeCustomer, getOwnSubscription, isPremiumUser } from '@/lib/subscription-utils';
import { checkOwnerAccess } from '@/lib/api-helpers';
import { getStripe } from '@/lib/stripe';

/** Starts Premium for the signed-in person. It covers every budget they own. */
export async function POST(request: Request) {
  try {
    const { user } = await getAuthenticatedUser();
    // Somebody else's budget would stay on its owner's plan, so buying Premium there would do nothing for it.
    const notOwner = await checkOwnerAccess();
    if (notOwner) return notOwner;
    const { successUrl, cancelUrl } = await request.json();

    // One person pays once.
    const plan = await getOwnSubscription(user.id);
    if (isPremiumUser(plan)) {
      return NextResponse.json(
        { error: 'You already have Premium. It covers every budget you own.' },
        { status: 409 }
      );
    }
    if (plan?.stripe_subscription_id && ['past_due', 'unpaid', 'incomplete'].includes(plan.status)) {
      return NextResponse.json(
        { error: "Your last payment didn't go through. Update your card to get Premium back." },
        { status: 409 }
      );
    }

    const stripe = getStripe();
    const customerId = await getOrCreateStripeCustomer(user.id, user.email!, stripe);

    // A checkout left open in another tab could be finished too, and then they'd pay twice.
    const unfinished = await stripe.checkout.sessions.list({ customer: customerId, status: 'open' });
    await Promise.all(unfinished.data.map(({ id }) => stripe.checkout.sessions.expire(id)));

    const metadata = { user_id: user.id };
    const settings = `${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/settings/subscription`;
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      payment_method_types: ['card'],
      payment_method_collection: 'if_required', // Only collect payment method if required after discounts
      line_items: [{ price: process.env.STRIPE_PREMIUM_ANNUAL_PRICE_ID!, quantity: 1 }],
      subscription_data: {
        // One free trial each.
        ...(!plan?.trial_start && { trial_period_days: 60 }),
        metadata,
      },
      allow_promotion_codes: true,
      success_url: successUrl || `${settings}?success=true`,
      cancel_url: cancelUrl || `${settings}?canceled=true`,
      metadata,
    });

    return NextResponse.json({ sessionId: session.id, url: session.url });
  } catch (error: any) {
    console.error('Error creating checkout session:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to create checkout session' },
      { status: 500 }
    );
  }
}
