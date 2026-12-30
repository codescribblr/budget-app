import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { finishDisconnects } from '@/lib/plaid/service';
import { sawEverythingGo } from '@/lib/budgets';
import { optionalDeleteBody } from '@/lib/row-precondition';
import { endPlanForGood } from '@/lib/stripe-plan';

/**
 * DELETE /api/user/delete-account
 * 
 * Deletes the user's account and all associated data.
 * This is a destructive action that cannot be undone.
 * 
 * CRITICAL: User can ONLY delete their account if they have NO accounts (owned or shared).
 * Deleted budgets that could still come back go for good, so the body names them: { losing: [ids] }.
 * One that isn't named stops it, because the person wasn't told.
 *
 * Their paid plan is canceled in Stripe first. If that fails, nothing here is deleted.
 */
export async function DELETE(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    
    // Use service role client to bypass RLS and get accurate account count
    // This ensures we see all accounts including ones that might be hidden by RLS
    const serviceRoleSupabase = createServiceRoleClient();
    
    // Check if user has any accounts (excluding soft-deleted ones)
    // Count owned accounts (non-deleted) using service role to bypass RLS
    const { count: ownedCount, error: ownedError } = await serviceRoleSupabase
      .from('budget_accounts')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', user.id)
      .is('deleted_at', null);
    // Not knowing isn't the same as having none.
    if (ownedError) throw ownedError;
    
    // Count shared accounts (where account is not deleted)
    // Use service role client to bypass RLS
    const { data: sharedAccounts, error: sharedError } = await serviceRoleSupabase
      .from('account_users')
      .select('account_id, budget_accounts!inner(deleted_at)')
      .eq('user_id', user.id)
      .eq('status', 'active');
    if (sharedError) throw sharedError;
    
    // Filter out entries where the account has been soft-deleted
    const sharedCount = sharedAccounts?.filter(
      (au: any) => !au.budget_accounts?.deleted_at
    ).length || 0;
    
    const totalAccountCount = (ownedCount || 0) + sharedCount;
    
    if (totalAccountCount > 0) {
      // If user owns accounts, they can delete their user account
      // But they must leave/delete all accounts first
      if ((ownedCount || 0) > 0) {
        return NextResponse.json(
          {
            error: 'You can’t delete your login while you still own a budget',
            ownedAccounts: ownedCount || 0,
            sharedAccounts: sharedCount || 0,
            message: 'To delete your login, first delete every budget you own and leave every shared budget.',
          },
          { status: 400 }
        );
      }
      
      // If user is only a member (not owner), they cannot delete their user account
      if (sharedCount > 0) {
        return NextResponse.json(
          {
            error: 'Unauthorized: Leave all shared budgets before you delete your login.',
            ownedAccounts: 0,
            sharedAccounts: sharedCount || 0,
          },
          { status: 403 }
        );
      }
    }

    if (!(await sawEverythingGo(user.id, (await optionalDeleteBody(request)).losing))) {
      return NextResponse.json(
        { error: 'You have a deleted budget that can still come back, and it would go for good. Check what would go, then try again.', code: 'changed' },
        { status: 409 }
      );
    }

    if (!(await endPlanForGood(user.id))) {
      return NextResponse.json(
        { error: 'We couldn’t cancel your Premium plan, so your login wasn’t deleted. Please try again in a few minutes.' },
        { status: 502 }
      );
    }

    // Get all accounts owned by this user (including soft-deleted ones for cleanup)
    const { data: ownedAccounts, error: everyError } = await serviceRoleSupabase
      .from('budget_accounts')
      .select('id')
      .eq('owner_id', user.id);
    if (everyError) throw everyError;

    // Delete all data for each account the user owns
    // Since data is now scoped by account_id/budget_account_id, we need to delete by account
    if (ownedAccounts && ownedAccounts.length > 0) {
      const accountIds = ownedAccounts.map(acc => acc.id);

      // Last chance to end bank connections. What's needed to do it is deleted below.
      await finishDisconnects(accountIds).catch(() => console.error('Could not end every bank connection before deleting a login'));

      // First, delete all account-scoped data (this will cascade delete related records)
      // Use service role client to delete account-scoped data (bypasses RLS)
      const accountScopedTables = [
        { table: 'transactions', field: 'budget_account_id' },
        { table: 'imported_transactions', field: 'account_id' },
        { table: 'merchant_mappings', field: 'account_id' },
        { table: 'merchant_groups', field: 'account_id' },
        { table: 'merchant_category_rules', field: 'account_id' },
        { table: 'pending_checks', field: 'account_id' },
        { table: 'credit_cards', field: 'account_id' },
        { table: 'accounts', field: 'account_id' },
        { table: 'categories', field: 'account_id' },
        { table: 'settings', field: 'account_id' },
        { table: 'goals', field: 'account_id' },
        { table: 'loans', field: 'account_id' },
        { table: 'csv_import_templates', field: 'account_id' },
        { table: 'category_monthly_funding', field: 'account_id' },
        { table: 'user_feature_flags', field: 'account_id' },
        { table: 'ai_conversations', field: 'account_id' },
        { table: 'tags', field: 'account_id' },
        { table: 'tag_rules', field: 'account_id' },
        { table: 'recurring_transactions', field: 'budget_account_id' },
        { table: 'non_cash_assets', field: 'account_id' },
      ];

      for (const { table, field } of accountScopedTables) {
        const { error } = await serviceRoleSupabase
          .from(table)
          .delete()
          .in(field, accountIds);

        if (error) {
          console.error(`Error deleting ${table}:`, error);
          // Don't throw - some tables might not exist or might have different field names
          // Continue with deletion
        }
      }
      
      // Delete account_invitations for these accounts (before deleting account_users)
      const { error: deleteInvitationsError } = await serviceRoleSupabase
        .from('account_invitations')
        .delete()
        .in('account_id', accountIds);
      
      if (deleteInvitationsError) {
        console.error('Error deleting account_invitations:', deleteInvitationsError);
        // Don't throw - invitations might not exist
      }
      
      // Delete account_users entries for these accounts
      const { error: deleteAccountUsersError } = await serviceRoleSupabase
        .from('account_users')
        .delete()
        .in('account_id', accountIds);
      
      if (deleteAccountUsersError) {
        console.error('Error deleting account_users:', deleteAccountUsersError);
        // Don't throw - account_users might already be deleted
      }
      
      // CRITICAL: Hard delete budget_accounts entries (not soft delete)
      // This is required because foreign key constraints prevent user deletion
      // if budget_accounts entries still reference the user, even if soft-deleted
      const { error: deleteBudgetAccountsError } = await serviceRoleSupabase
        .from('budget_accounts')
        .delete()
        .eq('owner_id', user.id);
      
      if (deleteBudgetAccountsError) {
        console.error('Error hard-deleting budget accounts:', deleteBudgetAccountsError);
        throw deleteBudgetAccountsError;
      }
    }
    
    // Delete account_invitations where user is the inviter
    const { error: deleteInvitationsByInviterError } = await serviceRoleSupabase
      .from('account_invitations')
      .delete()
      .eq('invited_by', user.id);
    
    if (deleteInvitationsByInviterError) {
      console.error('Error deleting invitations by inviter:', deleteInvitationsByInviterError);
      // Don't throw - invitations might not exist
    }

    // Also delete any remaining user-scoped data (for backwards compatibility)
    // Some tables might still have user_id but no account_id
    const userScopedTables = [
      'merchant_mappings',
      'pending_checks',
      'credit_cards',
      'accounts',
      'categories',
      'settings',
    ];

    for (const table of userScopedTables) {
      const { error } = await supabase
        .from(table)
        .delete()
        .eq('user_id', user.id);

      if (error) {
        // Ignore errors for tables that might not have user_id anymore
        // This is for backwards compatibility only
        console.warn(`Warning: Could not delete ${table} by user_id (might be account-scoped):`, error.message);
      }
    }

    // Then delete the user account
    // Use service role client for admin API operations (reuse the one we already created)
    const { error: deleteError } = await serviceRoleSupabase.auth.admin.deleteUser(user.id);

    if (deleteError) {
      console.error('Error deleting user account:', deleteError);
      throw deleteError;
    }

    return NextResponse.json({
      success: true,
      message: 'Your login was deleted',
    });
  } catch (error) {
    console.error('Error deleting account:', error);
    return NextResponse.json(
      { error: 'Couldn’t delete your login' },
      { status: 500 }
    );
  }
}


