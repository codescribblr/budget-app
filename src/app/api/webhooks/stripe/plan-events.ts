import type Stripe from 'stripe';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { createPaymentFailedNotification } from '@/lib/notifications/subscription-helpers';
import { disablePremiumAccess, enablePremiumAccess } from '@/lib/subscription-access-control';
import { planFromStripe } from '@/lib/stripe-plan';
import { isPremiumUser } from '@/lib/subscription-utils';

/**
 * Changes the plan saved for a Stripe subscription. It answers with whose plan it is and what
 * it was before, or null for a subscription nobody here has. A second subscription that was set
 * aside keeps its record up to date but has no user_id, so it never turns anybody's tools on or off.
 */
async function changePlan(subscriptionId: string, changes: Record<string, unknown>) {
  const plans = () => createServiceRoleClient().from('user_subscriptions');
  const { data: before, error } = await plans()
    .select('user_id,tier,status')
    .eq('stripe_subscription_id', subscriptionId)
    .maybeSingle();
  if (error) throw error;
  if (!before) return null;
  const { error: failed } = await plans()
    .update({ ...changes, updated_at: new Date().toISOString() })
    .eq('stripe_subscription_id', subscriptionId);
  if (failed) throw failed;
  return before;
}

/** An error here answers 500, and Stripe sends the event again later. */
export async function handlePlanEvent(event: Stripe.Event, stripe: Stripe): Promise<void> {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      if (!session.subscription) return;
      const subscription = await stripe.subscriptions.retrieve(session.subscription as string);
      const userId = session.metadata?.user_id || subscription.metadata?.user_id;
      if (!userId) {
        console.error('Checkout finished without a user_id:', session.id);
        return;
      }
      const { error } = await createServiceRoleClient()
        .from('user_subscriptions')
        .upsert({ user_id: userId, ...(await planFromStripe(subscription)) }, { onConflict: 'user_id' });
      if (error) throw error;
      await enablePremiumAccess(userId);
      return;
    }

    case 'customer.subscription.updated': {
      const plan = await planFromStripe(event.data.object);
      const before = await changePlan(event.data.object.id, plan);
      if (!before?.user_id) return;
      // Only when Premium starts or ends. In between, the tools somebody switched off stay off.
      if (isPremiumUser(before) && !isPremiumUser(plan)) await disablePremiumAccess(before.user_id);
      if (!isPremiumUser(before) && isPremiumUser(plan)) await enablePremiumAccess(before.user_id);
      return;
    }

    case 'customer.subscription.deleted': {
      const before = await changePlan(event.data.object.id, {
        tier: 'free',
        status: 'canceled',
        canceled_at: new Date().toISOString(),
      });
      if (before?.user_id) await disablePremiumAccess(before.user_id);
      return;
    }

    case 'invoice.payment_failed': {
      const invoice = event.data.object as any;
      const before = await changePlan(invoice.subscription, { status: 'past_due' });
      if (!before?.user_id) return;
      await disablePremiumAccess(before.user_id);
      const retry = invoice.next_payment_attempt;
      await createPaymentFailedNotification(
        before.user_id,
        invoice.subscription,
        retry ? new Date(retry * 1000).toISOString() : undefined
      ).catch((error) => console.error('Error sending payment failed notification:', error));
      return;
    }
  }
}
