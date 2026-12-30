import type Stripe from 'stripe';
import { getStripe } from './stripe';
import { getPriceInfoFromStripe } from './subscription-price-utils';
import { getOwnSubscription, type UserSubscription } from './subscription-utils';
import { createServiceRoleClient } from './supabase/server';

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

// Stripe can still charge for any other one, also when its first payment is on the way.
const OVER = ['canceled', 'incomplete_expired'];
const isGone = (error: unknown) => (error as { code?: string } | null)?.code === 'resource_missing';

/** Who this person is in Stripe. Before one plan covered every budget, each budget had its own, and the extra ones only say which budget they were for. */
async function customersOf(userId: string): Promise<string[]> {
  const db = createServiceRoleClient(), own = await getOwnSubscription(userId);
  const { data: budgets, error } = await db.from('budget_accounts').select('id').eq('owner_id', userId);
  if (error) throw error;
  const { data: extra, error: notRead } = await db.from('user_subscriptions').select('stripe_customer_id').is('user_id', null).in('account_id', budgets.map(({ id }) => id));
  if (notRead) throw notRead;
  return [...new Set([own, ...extra].map((plan) => plan?.stripe_customer_id).filter((id): id is string => !!id))];
}

/**
 * Ends somebody's plan right away, with no refund, because their login is about to be deleted.
 * It asks Stripe what is live, since the saved plan can be out of date. False means Stripe couldn't
 * do it. The login has to stay then, or they'd keep paying with no way to sign in and stop it.
 */
export async function endPlanForGood(userId: string): Promise<boolean> {
  const customers = await customersOf(userId);
  if (!customers.length) return true; // They never went to pay.
  try {
    const stripe = getStripe();
    for (const customer of customers) {
      await endPlansOf(stripe, customer).catch((error) => {
        if (!isGone(error)) throw error; // Deleting a customer in Stripe ends their subscriptions.
      });
    }
    return true;
  } catch (error) {
    console.error('Stripe could not cancel a plan before a login was deleted:', error);
    return false;
  }
}

async function endPlansOf(stripe: Stripe, customer: string) {
  // A checkout that's still open in another tab could start a new plan afterward.
  const { data: unfinished } = await stripe.checkout.sessions.list({ customer, status: 'open' });
  await Promise.all(unfinished.map(({ id }) => stripe.checkout.sessions.expire(id)));
  const { data } = await stripe.subscriptions.list({ customer, limit: 100 });
  for (const { id } of data.filter(({ status }) => !OVER.includes(status))) {
    await stripe.subscriptions.cancel(id, { prorate: false, invoice_now: false }).catch((error) => {
      if (!isGone(error)) throw error;
    });
  }
}
