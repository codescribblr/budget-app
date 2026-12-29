import { createServiceRoleClient } from './supabase/server';
import type Stripe from 'stripe';

/**
 * Custom error for premium subscription requirements
 */
export class PremiumRequiredError extends Error {
  constructor(message: string = 'Premium subscription required') {
    super(message);
    this.name = 'PremiumRequiredError';
  }
}

export interface UserSubscription {
  id: number;
  user_id: string | null;
  tier: 'free' | 'premium';
  status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete' | 'incomplete_expired' | 'unpaid';
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_price_id: string | null;
  billing_amount: number | null;
  billing_interval: 'month' | 'year' | 'day' | 'week' | null;
  billing_currency: string | null;
  trial_start: string | null;
  trial_end: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  canceled_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * The plan that covers a budget, which is always its owner's. A deleted budget has none.
 * This reads for any budget, so the caller has already checked that the person may open it.
 */
export async function getUserSubscription(budgetId: number | null): Promise<UserSubscription | null> {
  if (!budgetId) return null;
  const { data, error } = await createServiceRoleClient()
    .rpc('budget_subscription', { p_budget: budgetId }, { get: true })
    .maybeSingle();
  if (error) {
    console.error('Error fetching subscription:', error);
    return null;
  }
  return data as UserSubscription | null;
}

/** Somebody's own plan, whichever budget they have open. */
export async function getOwnSubscription(userId: string): Promise<UserSubscription | null> {
  const { data, error } = await createServiceRoleClient()
    .from('user_subscriptions')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Check if subscription is in an active state
 */
export function hasActiveSubscription(subscription: Pick<UserSubscription, 'tier' | 'status'> | null): boolean {
  if (!subscription) return false;
  
  const activeStatuses = ['active', 'trialing'];
  return activeStatuses.includes(subscription.status);
}

/**
 * Check if user has premium access
 */
export function isPremiumUser(subscription: Pick<UserSubscription, 'tier' | 'status'> | null): boolean {
  if (!subscription) return false;
  
  return subscription.tier === 'premium' && hasActiveSubscription(subscription);
}

/**
 * Get days remaining in trial
 */
export function getTrialDaysRemaining(subscription: UserSubscription | null): number | null {
  if (!subscription || subscription.status !== 'trialing' || !subscription.trial_end) {
    return null;
  }
  
  const trialEnd = new Date(subscription.trial_end);
  const now = new Date();
  const diffTime = trialEnd.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  
  return Math.max(0, diffDays);
}

/**
 * Require premium subscription (throws PremiumRequiredError if not premium)
 */
export async function requirePremiumSubscription(accountId: number | null): Promise<UserSubscription> {
  const subscription = await getUserSubscription(accountId);

  if (!isPremiumUser(subscription)) {
    throw new PremiumRequiredError('Premium subscription required');
  }

  return subscription!;
}

/** The person's Stripe customer, made the first time they go to pay. */
export async function getOrCreateStripeCustomer(
  userId: string,
  email: string,
  stripe: Stripe
): Promise<string> {
  const existing = await getOwnSubscription(userId);
  if (existing?.stripe_customer_id) return existing.stripe_customer_id;

  const customer = await stripe.customers.create({ email, metadata: { user_id: userId } });
  const plans = createServiceRoleClient().from('user_subscriptions');
  const { error } = existing
    ? await plans.update({ stripe_customer_id: customer.id }).eq('user_id', userId)
    : await plans.insert({ user_id: userId, stripe_customer_id: customer.id, tier: 'free', status: 'active' });
  if (error) throw error;
  return customer.id;
}
