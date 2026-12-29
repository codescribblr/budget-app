import { createServiceRoleClient } from './supabase/server';
import { getOwnSubscription, isPremiumUser } from './subscription-utils';
import { setupPremiumFeatures } from './premium-feature-setup';

/** The tools that come on when somebody gets Premium and go off when it ends. */
export const PREMIUM_FEATURES = [
  'category_types',
  'priority_system',
  'smart_allocation',
  'income_buffer',
  'goals',
  'loans',
  'advanced_reporting',
  'ai_chat',
  'automatic_imports',
];

const DAY = 86_400_000;

/** Turns the Premium tools on or off in every budget somebody owns. Their data stays either way. */
async function setPremiumTools(userId: string, enabled: boolean, onlyBudget?: number): Promise<number[]> {
  const db = createServiceRoleClient();
  const { data: budgets, error } = await db
    .from('budget_accounts')
    .select('id')
    .eq('owner_id', userId)
    .is('deleted_at', null);
  if (error) throw error;
  const ids = (budgets ?? []).map((budget) => budget.id as number).filter((id) => !onlyBudget || id === onlyBudget);
  if (!ids.length) return ids;

  const now = new Date().toISOString();
  const { error: failed } = await db.from('user_feature_flags').upsert(
    ids.flatMap((id) =>
      PREMIUM_FEATURES.map((feature) => ({
        account_id: id,
        user_id: userId,
        feature_name: feature,
        enabled,
        ...(enabled ? { enabled_at: now, disabled_at: null } : { disabled_at: now }),
        updated_at: now,
      }))
    ),
    { onConflict: 'account_id,feature_name' }
  );
  if (failed) throw failed;
  return ids;
}

export async function enablePremiumAccess(userId: string, onlyBudget?: number): Promise<void> {
  const db = createServiceRoleClient();
  for (const budgetId of await setPremiumTools(userId, true, onlyBudget)) {
    await setupPremiumFeatures(db, budgetId, userId);
  }
}

/** A new budget starts with the Premium tools on when its owner already has Premium. */
export async function startNewBudget(userId: string, budgetId: number): Promise<void> {
  try {
    if (isPremiumUser(await getOwnSubscription(userId))) await enablePremiumAccess(userId, budgetId);
  } catch (error) {
    // The budget is there and works. Its Premium tools can be switched on in Settings.
    console.error('Error turning on Premium tools for a new budget:', error);
  }
}

/** Does nothing while the person still has Premium. */
export async function disablePremiumAccess(userId: string): Promise<void> {
  if (!isPremiumUser(await getOwnSubscription(userId))) await setPremiumTools(userId, false);
}

/** The daily check, for a trial or payment that ended without Stripe telling us. */
export async function checkAndDisableExpiredSubscriptions(): Promise<{
  disabled: number;
  errors: number;
}> {
  const db = createServiceRoleClient();

  // Stripe says what a finished trial became. A day later it hasn't, so the trial is over.
  const { error: trialError } = await db
    .from('user_subscriptions')
    .update({ status: 'canceled', updated_at: new Date().toISOString() })
    .eq('status', 'trialing')
    .lt('trial_end', new Date(Date.now() - DAY).toISOString());

  const { data: ended, error } = await db
    .from('user_subscriptions')
    .select('user_id')
    .eq('tier', 'premium')
    .in('status', ['past_due', 'unpaid', 'canceled', 'incomplete_expired'])
    .not('user_id', 'is', null);

  if (trialError || error) {
    console.error('Error fetching expired subscriptions:', trialError || error);
    return { disabled: 0, errors: 1 };
  }

  let disabled = 0;
  let errors = 0;
  for (const { user_id } of ended ?? []) {
    try {
      await disablePremiumAccess(user_id);
      disabled++;
    } catch (error) {
      console.error('Error turning off Premium tools:', error);
      errors++;
    }
  }
  return { disabled, errors };
}
