import type Stripe from 'stripe';
import { getPriceInfoFromStripe } from './subscription-price-utils';
import type { UserSubscription } from './subscription-utils';

const time = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000).toISOString() : null);

/** What Stripe says about a subscription, as the columns of user_subscriptions. */
export async function planFromStripe(subscription: Stripe.Subscription) {
  const stripe = subscription as any;
  const priceId: string | undefined = stripe.items.data[0]?.price.id;
  const price = priceId ? await getPriceInfoFromStripe(priceId) : null;
  const status = stripe.status as UserSubscription['status'];
  return {
    tier: ['canceled', 'incomplete_expired'].includes(status) ? ('free' as const) : ('premium' as const),
    status,
    stripe_subscription_id: stripe.id as string,
    stripe_customer_id: stripe.customer as string,
    stripe_price_id: priceId ?? null,
    // A price Stripe can't show right now keeps the one already saved.
    ...(price && { billing_amount: price.amount, billing_interval: price.interval, billing_currency: price.currency }),
    // A plan without a trial keeps the dates of an earlier one, so nobody gets a second free trial.
    ...(stripe.trial_start && { trial_start: time(stripe.trial_start), trial_end: time(stripe.trial_end) }),
    current_period_start: time(stripe.current_period_start),
    current_period_end: time(stripe.current_period_end),
    cancel_at_period_end: Boolean(stripe.cancel_at_period_end),
    canceled_at: time(stripe.canceled_at),
    updated_at: new Date().toISOString(),
  };
}
