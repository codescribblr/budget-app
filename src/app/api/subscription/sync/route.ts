import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { disablePremiumAccess, enablePremiumAccess } from '@/lib/subscription-access-control';
import { getStripe } from '@/lib/stripe';
import { planFromStripe } from '@/lib/stripe-plan';
import { getOwnSubscription, isPremiumUser } from '@/lib/subscription-utils';

// Which of somebody's subscriptions counts: one that works, then one with a payment problem, then one that ended.
const ORDER = ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'incomplete_expired', 'canceled'];
const rank = ({ status }: Stripe.Subscription) => (ORDER.indexOf(status) + 1 || ORDER.length + 1);

/**
 * POST /api/subscription/sync
 * Asks Stripe about the signed-in person's own plan, for when a webhook hasn't arrived.
 */
export async function POST() {
  try {
    const { user } = await getAuthenticatedUser();
    const db = createServiceRoleClient();
    const before = await getOwnSubscription(user.id);
    const stripe = getStripe();

    const customerId =
      before?.stripe_customer_id ??
      (await stripe.customers.list({ email: user.email!, limit: 1 })).data[0]?.id;
    if (!customerId) {
      return NextResponse.json(
        { error: 'No Stripe customer found. Please complete checkout first.' },
        { status: 404 }
      );
    }

    const { data: subscriptions } = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 10 });
    const [found] = subscriptions
      .filter(({ metadata }) => !metadata?.user_id || metadata.user_id === user.id)
      .sort((a, b) => rank(a) - rank(b));

    if (!found) {
      // Premium that never came from Stripe isn't Stripe's to end.
      if (before?.tier !== 'premium' || !before.stripe_subscription_id) {
        return NextResponse.json({ error: 'No subscription found in Stripe.' }, { status: 404 });
      }
      const now = new Date().toISOString();
      const { error } = await db
        .from('user_subscriptions')
        .update({ tier: 'free', status: 'canceled', canceled_at: now, updated_at: now })
        .eq('user_id', user.id);
      if (error) throw error;
      await disablePremiumAccess(user.id);
      return NextResponse.json({
        success: true,
        subscription: { tier: 'free', status: 'canceled' },
        synced: true,
        changes: ['downgraded_to_free'],
      });
    }

    const plan = await planFromStripe(found);
    const { data: saved, error } = await db
      .from('user_subscriptions')
      .upsert({ user_id: user.id, ...plan }, { onConflict: 'user_id' })
      .select()
      .single();
    if (error) throw error;

    const changes: string[] = [];
    if (before && before.status !== plan.status) changes.push(`status_changed_from_${before.status}_to_${plan.status}`);
    if (before && before.tier !== plan.tier) changes.push(plan.tier === 'free' ? 'downgraded_to_free' : 'upgraded_to_premium');

    // Tools somebody switched off themselves stay off while Premium carries on.
    if (!isPremiumUser(plan)) {
      await disablePremiumAccess(user.id);
      changes.push('premium_access_disabled');
    } else if (!isPremiumUser(before)) {
      await enablePremiumAccess(user.id);
      changes.push('premium_access_re_enabled');
    }

    const pastDue = ['past_due', 'unpaid', 'incomplete'].includes(plan.status);
    return NextResponse.json({
      success: true,
      subscription: saved,
      synced: true,
      changes,
      daysLate:
        pastDue && plan.current_period_end
          ? Math.max(0, Math.floor((Date.now() - Date.parse(plan.current_period_end)) / 86_400_000))
          : null,
      requiresBillingUpdate: pastDue,
    });
  } catch (error: any) {
    console.error('Error syncing subscription:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to sync subscription' },
      { status: 500 }
    );
  }
}
