/**
 * Job handlers for scheduled jobs
 */

import { cleanupAgentRecords } from '@/lib/agents/oauth';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { cleanupApiKeyUsageLogs } from '@/lib/external-api/auth';
import { cleanupIdempotencyRecords } from '@/lib/external-api/idempotency';
import { syncAllRentCastAssetsForAccount } from '@/lib/integrations/rentcast/sync';
import {
  EXTERNAL_API_IDEMPOTENCY_TTL_HOURS,
  EXTERNAL_API_USAGE_LOG_RETENTION_DAYS,
} from '@/lib/external-api/constants';
import { processRecurringNotifications } from '@/lib/recurring-transactions/recurring-notification-check';
import { checkEveryBudget } from '@/lib/recurring-charges/run';
import { processBudgetAlerts } from '@/lib/budget/budget-alert-check';
import { NotificationService } from '@/lib/notifications/notification-service';
import { getUsersNeedingTrialNotifications, createTrialEndingNotification } from '@/lib/notifications/subscription-helpers';
import { checkAndDisableExpiredSubscriptions } from '@/lib/subscription-access-control';

const notificationService = new NotificationService();

export interface JobResult {
  success: boolean;
  message?: string;
  error?: string;
}

/**
 * Handler for check_recurring_transactions job. Budgets that moved to
 * Subscriptions & bills are checked by the second half, the rest by the first.
 */
export async function handleCheckRecurringTransactions(): Promise<JobResult> {
  const [old, current] = [await checkOldRecurring(), await checkSubscriptions()];
  return {
    success: old.success && current.success,
    message: [old, current].map((result) => result.message ?? result.error).join('. '),
  };
}

async function checkSubscriptions(): Promise<JobResult> {
  try {
    const { checked, sent, failed } = await checkEveryBudget(createServiceRoleClient(), new Date().toISOString().slice(0, 10));
    // A failed job stops until someone looks at it, so one bad budget can't stop everyone else's alerts.
    return {
      success: checked > 0 || !failed,
      message: `Checked ${checked} budget(s) for subscriptions and bills, sent ${sent} message(s)${failed ? `, ${failed} failed` : ''}`,
    };
  } catch (error: any) {
    console.error('Error checking subscriptions and bills:', error);
    return { success: false, error: error.message };
  }
}

async function checkOldRecurring(): Promise<JobResult> {
  try {
    const result = await processRecurringNotifications();

    const messages: string[] = [];
    if (result.remindersSent > 0) {
      messages.push(`Sent ${result.remindersSent} upcoming reminders`);
    }
    if (result.insufficientFundsSent > 0) {
      messages.push(`Sent ${result.insufficientFundsSent} insufficient funds alerts`);
    }
    if (result.amountChangedSent > 0) {
      messages.push(`Sent ${result.amountChangedSent} amount changed alerts`);
    }
    if (result.missedSent > 0) {
      messages.push(`Sent ${result.missedSent} missed payment alerts`);
    }
    if (result.occurrencesResolved > 0) {
      messages.push(`Resolved ${result.occurrencesResolved} occurrences`);
    }
    if (result.deactivated > 0) {
      messages.push(`Deactivated ${result.deactivated} patterns`);
    }

    return {
      success: true,
      message: messages.length > 0 ? messages.join(', ') : 'No recurring notifications to send',
    };
  } catch (error: any) {
    console.error('Error in check recurring transactions job:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Handler for check_budget_alerts job
 */
export async function handleCheckBudgetAlerts(): Promise<JobResult> {
  try {
    const result = await processBudgetAlerts();
    const messages: string[] = [];
    if (result.categoryAlertsSent > 0) {
      messages.push(`Sent ${result.categoryAlertsSent} category over budget alert(s)`);
    }
    if (result.lowBalanceAlertsSent > 0) {
      messages.push(`Sent ${result.lowBalanceAlertsSent} low balance alert(s)`);
    }
    return {
      success: true,
      message: messages.length > 0 ? messages.join(', ') : 'No budget alerts to send',
    };
  } catch (error: any) {
    console.error('Error in check budget alerts job:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Handler for send_notifications job
 */
export async function handleSendNotifications(): Promise<JobResult> {
  try {
    await notificationService.sendScheduledNotifications();
    return { success: true, message: 'Scheduled notifications processed' };
  } catch (error: any) {
    console.error('Error in send notifications job:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Handler for monthly_rollover job
 * Monthly funding rollover - resets monthly funding tracking for the new month
 * Scheduled for midnight UTC on the 1st, but executes when cron runs (currently 8 AM UTC daily)
 */
export async function handleMonthlyRollover(): Promise<JobResult> {
  try {
    // This job doesn't need to do anything currently
    // Monthly funding records are created on-demand when allocations are made
    // Old records are kept for historical tracking
    
    // In the future, we could:
    // - Archive old funding records
    // - Send notifications about underfunded categories
    // - Generate monthly reports
    
    console.log('Monthly funding rollover completed');
    return { success: true, message: 'Monthly rollover completed' };
  } catch (error: any) {
    console.error('Error in monthly rollover job:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Handler for net_worth_snapshot job
 * Creates daily snapshots of net worth for all budget accounts
 * Runs daily to track net worth changes over time
 */
export async function handleNetWorthSnapshot(): Promise<JobResult> {
  try {
    const supabase = createServiceRoleClient();
    
    // Get all active budget accounts
    const { data: budgetAccounts, error: accountsError } = await supabase
      .from('budget_accounts')
      .select('id')
      .is('deleted_at', null);
    
    if (accountsError) {
      console.error('Error fetching budget accounts:', accountsError);
      return { success: false, error: accountsError.message };
    }
    
    if (!budgetAccounts || budgetAccounts.length === 0) {
      return { success: true, message: 'No budget accounts to process' };
    }
    
    let processed = 0;
    let errors = 0;
    const today = new Date().toISOString().split('T')[0];
    
    // Process each budget account
    for (const account of budgetAccounts) {
      try {
        // Get all accounts (only those included in totals)
        const { data: accounts } = await supabase
          .from('accounts')
          .select('balance, include_in_totals')
          .eq('account_id', account.id);
        
        // Get all credit cards (all credit cards are liabilities for net worth)
        const { data: creditCards } = await supabase
          .from('credit_cards')
          .select('current_balance')
          .eq('account_id', account.id);
        
        // Get all loans (only those included in net worth)
        const { data: loans } = await supabase
          .from('loans')
          .select('balance, include_in_net_worth')
          .eq('account_id', account.id);
        
        // Get all assets
        const { data: assets } = await supabase
          .from('non_cash_assets')
          .select('current_value')
          .eq('account_id', account.id);
        
        // Calculate totals
        const totalAccounts = (accounts || [])
          .filter(acc => acc.include_in_totals === true)
          .reduce((sum, acc) => sum + Number(acc.balance || 0), 0);
        
        const totalCreditCards = (creditCards || [])
          .reduce((sum, cc) => sum + Number(cc.current_balance || 0), 0);
        
        const totalLoans = (loans || [])
          .filter(loan => loan.include_in_net_worth === true)
          .reduce((sum, loan) => sum + Number(loan.balance || 0), 0);
        
        const totalAssets = (assets || [])
          .reduce((sum, asset) => sum + Number(asset.current_value || 0), 0);
        
        // Net worth = accounts + assets - credit cards - loans
        const netWorth = totalAccounts + totalAssets - totalCreditCards - totalLoans;
        
        // Upsert snapshot for today
        const { error: snapshotError } = await supabase
          .from('net_worth_snapshots')
          .upsert({
            budget_account_id: account.id,
            snapshot_date: today,
            total_accounts: totalAccounts,
            total_credit_cards: totalCreditCards,
            total_loans: totalLoans,
            total_assets: totalAssets,
            net_worth: netWorth,
          }, {
            onConflict: 'budget_account_id,snapshot_date'
          });
        
        if (snapshotError) {
          console.error(`Error creating snapshot for account ${account.id}:`, snapshotError);
          errors++;
        } else {
          processed++;
        }
      } catch (error: any) {
        console.error(`Error processing account ${account.id}:`, error);
        errors++;
      }
    }
    
    return {
      success: errors === 0,
      message: `Created net worth snapshots for ${processed} accounts${errors > 0 ? `, ${errors} errors` : ''}`,
    };
  } catch (error: any) {
    console.error('Error in net worth snapshot job:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Handler for check_trial_periods job
 * Checks all trialing subscriptions and sends notifications for trials ending soon
 * Also disables premium access for expired trials
 */
export async function handleCheckTrialPeriods(): Promise<JobResult> {
  try {
    // Step 1: Send trial ending notifications
    const usersNeedingNotifications = await getUsersNeedingTrialNotifications();
    
    let notificationsSent = 0;
    let notificationErrors = 0;

    for (const user of usersNeedingNotifications) {
      try {
        await createTrialEndingNotification(
          user.userId,
          user.accountId,
          user.daysRemaining,
          user.trialEnd
        );
        notificationsSent++;
      } catch (error: any) {
        console.error(`Error sending trial notification for user ${user.userId}:`, error);
        notificationErrors++;
      }
    }

    // Step 2: Disable premium access for expired subscriptions
    const { disabled, errors } = await checkAndDisableExpiredSubscriptions();

    const messages: string[] = [];
    if (notificationsSent > 0) messages.push(`Sent ${notificationsSent} trial ending notifications`);
    if (notificationErrors > 0) messages.push(`${notificationErrors} notification errors`);
    if (disabled > 0) messages.push(`Disabled premium access for ${disabled} accounts`);
    if (errors > 0) messages.push(`${errors} disable errors`);

    return {
      success: notificationErrors === 0 && errors === 0,
      message: messages.length > 0 ? messages.join(', ') : 'No trial notifications needed',
    };
  } catch (error: any) {
    console.error('Error in check trial periods job:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Handler for suggest_merchant_groupings job
 * Loads ungrouped patterns, calls Gemini to suggest groupings, post-filters by rejections, persists suggestions.
 */
export async function handleSuggestMerchantGroupings(): Promise<JobResult> {
  try {
    // Disable weekly Gemini merchant suggestions without removing the job.
    // Default unchanged (enabled). Set DISABLE_SUGGEST_MERCHANT_GROUPINGS=true
    // or GEMINI_MERCHANT_SUGGESTIONS_ENABLED=false to skip.
    const disabledFlag = process.env.DISABLE_SUGGEST_MERCHANT_GROUPINGS;
    const enabledFlag = process.env.GEMINI_MERCHANT_SUGGESTIONS_ENABLED;
    const disabled =
      disabledFlag === 'true' ||
      disabledFlag === '1' ||
      enabledFlag === 'false' ||
      enabledFlag === '0';
    if (disabled) {
      return {
        success: true,
        message:
          'suggest_merchant_groupings skipped (DISABLE_SUGGEST_MERCHANT_GROUPINGS or GEMINI_MERCHANT_SUGGESTIONS_ENABLED=false)',
      };
    }

    const supabase = createServiceRoleClient();
    const { generateMerchantSuggestions, rejectionKey } = await import('@/lib/ai/merchant-suggestions');

    const LIMIT = 500;
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const sixMonthsAgoStr = sixMonthsAgo.toISOString();

    const { data: ungrouped, error: patternsError } = await supabase
      .from('global_merchant_patterns')
      .select('id, pattern, normalized_pattern, usage_count')
      .is('global_merchant_id', null)
      .gte('last_seen_at', sixMonthsAgoStr)
      .order('usage_count', { ascending: false })
      .limit(LIMIT);

    if (patternsError) {
      console.error('Error fetching ungrouped patterns:', patternsError);
      return { success: false, error: patternsError.message };
    }
    if (!ungrouped || ungrouped.length === 0) {
      return { success: true, message: 'No ungrouped patterns to suggest' };
    }

    const { data: rejections } = await supabase
      .from('global_merchant_pattern_rejections')
      .select('pattern_id, rejected_global_merchant_id, rejected_suggested_display_name');

    const rejectionSet = new Set<string>();
    for (const r of rejections || []) {
      if (r.rejected_global_merchant_id != null) {
        rejectionSet.add(rejectionKey(r.pattern_id, r.rejected_global_merchant_id, null));
      }
      if (r.rejected_suggested_display_name) {
        rejectionSet.add(rejectionKey(r.pattern_id, null, r.rejected_suggested_display_name));
      }
    }

    const { data: merchants } = await supabase
      .from('global_merchants')
      .select('id, display_name')
      .in('status', ['active', 'draft']);

    const { suggestions } = await generateMerchantSuggestions(
      ungrouped,
      merchants || [],
      rejectionSet
    );

    if (suggestions.length === 0) {
      return { success: true, message: 'No new suggestions after filtering' };
    }

    const batchId = `suggest_${new Date().toISOString().slice(0, 10)}`;
    let created = 0;
    for (const s of suggestions) {
      const validMerchantId = s.suggested_merchant_id != null && (merchants || []).some(m => m.id === s.suggested_merchant_id)
        ? s.suggested_merchant_id
        : null;
      const validName = (s.suggested_display_name || '').trim() || null;
      if (validMerchantId === null && validName === null) continue;

      const { data: row, error: insertError } = await supabase
        .from('global_merchant_suggestions')
        .insert({
          suggested_global_merchant_id: validMerchantId,
          suggested_display_name: validName,
          status: 'pending',
          batch_id: batchId,
          metadata: {},
        })
        .select('id')
        .single();

      if (insertError || !row) {
        console.error('Error inserting suggestion:', insertError);
        continue;
      }
      for (const pid of s.pattern_ids) {
        await supabase.from('global_merchant_suggestion_patterns').insert({
          suggestion_id: row.id,
          pattern_id: pid,
        });
      }
      created++;
    }

    return {
      success: true,
      message: `Created ${created} suggestion(s) in batch ${batchId}`,
    };
  } catch (error: any) {
    console.error('Error in suggest_merchant_groupings job:', error);
    return { success: false, error: error.message || 'Job failed' };
  }
}

/**
 * Handler for backfill_unlinked_merchants job
 * Pages through transactions with no merchant group and links them (weekly).
 */
export async function handleBackfillUnlinkedMerchants(): Promise<JobResult> {
  try {
    const { backfillUnlinkedMerchantTransactions } = await import(
      '@/lib/db/backfill-unlinked-merchants'
    );

    // Multiple pages per cron tick, stay well under Vercel 300s
    const MAX_PAGES = 10;
    const PAGE_SIZE = 200;
    let cursor: number | null = 0;
    let scanned = 0;
    let linkedGlobal = 0;
    let fallbackCreated = 0;
    let stillUnlinked = 0;

    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await backfillUnlinkedMerchantTransactions({
        limit: PAGE_SIZE,
        cursor,
      });
      scanned += result.scanned;
      linkedGlobal += result.linked_global;
      fallbackCreated += result.fallback_created;
      stillUnlinked += result.still_unlinked;
      if (!result.next_cursor || result.scanned === 0) break;
      cursor = result.next_cursor;
    }

    return {
      success: true,
      message: `Backfill scanned ${scanned}: linked_global=${linkedGlobal}, fallback_created=${fallbackCreated}, still_unlinked=${stillUnlinked}`,
    };
  } catch (error: any) {
    console.error('Error in backfill_unlinked_merchants job:', error);
    return { success: false, error: error.message || 'Job failed' };
  }
}

/**
 * Handler for cleanup_empty_merchant_groups job
 * Set-based delete of empty unlinked per-user merchant groups (weekly).
 */
export async function handleCleanupEmptyMerchantGroups(): Promise<JobResult> {
  try {
    const { cleanupEmptyMerchantGroups } = await import(
      '@/lib/db/cleanup-empty-merchant-groups'
    );
    const result = await cleanupEmptyMerchantGroups();
    return {
      success: true,
      message: `Deleted ${result.deleted} empty merchant group(s)`,
    };
  } catch (error: any) {
    console.error('Error in cleanup_empty_merchant_groups job:', error);
    return { success: false, error: error.message || 'Job failed' };
  }
}

/**
 * Handler for cleanup_api_key_logs job
 * Deletes usage logs older than 90 days, stale idempotency records and expired agent sign-ins
 */
export async function handleCleanupApiKeyLogs(): Promise<JobResult> {
  try {
    const usageDeleted = await cleanupApiKeyUsageLogs(EXTERNAL_API_USAGE_LOG_RETENTION_DAYS);
    const idempotencyDeleted = await cleanupIdempotencyRecords(EXTERNAL_API_IDEMPOTENCY_TTL_HOURS);
    const agentDeleted = await cleanupAgentRecords();
    // Usage records are extra. Trouble with them never fails this job.
    const { data: useDeleted, error: useError } = await createServiceRoleClient().rpc('clean_usage_events');
    if (useError) console.error('Could not clean up old usage records:', useError);

    return {
      success: true,
      message: `Deleted ${usageDeleted} usage log(s), ${idempotencyDeleted} idempotency record(s), ${agentDeleted} expired agent record(s) and ${useDeleted ?? 0} old usage record(s)`,
    };
  } catch (error: any) {
    console.error('Error in cleanup_api_key_logs job:', error);
    return { success: false, error: error.message || 'Job failed' };
  }
}

/**
 * Handler for rentcast_sync job
 * Syncs RentCast valuations for all enabled real estate assets
 */
export async function handleRentCastSync(): Promise<JobResult> {
  try {
    const supabase = createServiceRoleClient();

    const { data: integrations, error } = await supabase
      .from('integration_settings')
      .select('account_id')
      .eq('integration_type', 'rentcast')
      .eq('is_enabled', true)
      .not('encrypted_api_key', 'is', null);

    if (error) {
      console.error('Error fetching RentCast integrations:', error);
      return { success: false, error: error.message };
    }

    if (!integrations || integrations.length === 0) {
      return { success: true, message: 'No active RentCast integrations to sync' };
    }

    let totalSynced = 0;
    let totalSkipped = 0;
    let totalFailed = 0;

    for (const integration of integrations) {
      const result = await syncAllRentCastAssetsForAccount(supabase, integration.account_id);
      totalSynced += result.synced;
      totalSkipped += result.skipped;
      totalFailed += result.failed;
    }

    return {
      success: totalFailed === 0,
      message: `RentCast sync completed: ${totalSynced} synced, ${totalSkipped} skipped, ${totalFailed} failed`,
    };
  } catch (error: any) {
    console.error('Error in rentcast_sync job:', error);
    return { success: false, error: error.message || 'Job failed' };
  }
}

/**
 * Get handler function for a job type
 */
export function getJobHandler(jobType: string): (() => Promise<JobResult>) | null {
  switch (jobType) {
    case 'check_recurring_transactions':
      return handleCheckRecurringTransactions;
    case 'check_budget_alerts':
      return handleCheckBudgetAlerts;
    case 'send_notifications':
      return handleSendNotifications;
    case 'monthly_rollover':
      return handleMonthlyRollover;
    case 'net_worth_snapshot':
      return handleNetWorthSnapshot;
    case 'check_trial_periods':
      return handleCheckTrialPeriods;
    case 'suggest_merchant_groupings':
      return handleSuggestMerchantGroupings;
    case 'backfill_unlinked_merchants':
      return handleBackfillUnlinkedMerchants;
    case 'cleanup_empty_merchant_groups':
      return handleCleanupEmptyMerchantGroups;
    case 'cleanup_api_key_logs':
      return handleCleanupApiKeyLogs;
    case 'rentcast_sync':
      return handleRentCastSync;
    default:
      return null;
  }
}


