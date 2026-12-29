import { rowPrecondition, staleRowResponse, optionalDeleteBody } from "@/lib/row-precondition";
import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { finishDisconnects } from '@/lib/plaid/service';
import { isBudgetColor } from '@/lib/budget-colors';
import { budgetName, budgetProblem } from '@/lib/budgets';

/**
 * GET /api/budget-accounts/[id]
 * What's inside a budget, for its owner to see before deleting it
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const accountId = Number((await params).id);
    const { data: budget } = Number.isSafeInteger(accountId)
      ? await supabase.from('budget_accounts').select('id').eq('id', accountId).eq('owner_id', user.id).is('deleted_at', null).maybeSingle()
      : { data: null };
    if (!budget) return NextResponse.json({ error: 'Budget not found' }, { status: 404 });

    const count = async (table: string, column = 'account_id') => {
      const { count: rows, error } = await supabase.from(table).select('id', { count: 'exact', head: true }).eq(column, accountId);
      if (error) throw error;
      return rows ?? 0;
    };
    const [cash, cards, loans, assets, envelopes, transactions, members] = await Promise.all([
      count('accounts'), count('credit_cards'), count('loans'), count('non_cash_assets'),
      count('categories'), count('transactions', 'budget_account_id'), count('account_users'),
    ]);
    // The owner is a member too.
    return NextResponse.json({ accounts: cash + cards + loans + assets, envelopes, transactions, people: Math.max(0, members - 1) });
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Error counting what a budget holds:', error);
    return NextResponse.json({ error: 'Couldn’t load what’s in this budget' }, { status: 500 });
  }
}

/**
 * PUT /api/budget-accounts/[id]
 * Changes a budget's name, and its color when the body has one
 * Only account owners can update their accounts
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const { id } = await params;
    const accountId = parseInt(id);

    if (isNaN(accountId)) {
      return NextResponse.json(
        { error: 'Invalid budget ID' },
        { status: 400 }
      );
    }

    const body = await request.json();
    const name = budgetName(body.name);
    const guard = rowPrecondition(body, await getActiveAccountId());
    if (guard.response) return guard.response;

    if (!name || (body.color !== undefined && !isBudgetColor(body.color))) {
      return NextResponse.json(
        { error: 'Enter a budget name of up to 60 characters' },
        { status: 400 }
      );
    }

    // Verify user is the account owner
    const { data: account, error: accountError } = await supabase
      .from('budget_accounts')
      .select('owner_id, name')
      .eq('id', accountId)
      .is('deleted_at', null)
      .single();

    if (accountError || !account) {
      return NextResponse.json(
        { error: 'Budget not found' },
        { status: 404 }
      );
    }

    if (account.owner_id !== user.id) {
      return NextResponse.json(
        { error: 'Only budget owners can rename a budget' },
        { status: 403 }
      );
    }

    // Update the account name
    let query=supabase.from('budget_accounts').update({name,...(body.color && {color:body.color}),updated_at:new Date().toISOString()}).eq('id',accountId).eq('owner_id',user.id).is('deleted_at',null);
    if (guard.revision) query=query.eq('revision',guard.revision);
    const {data:updatedAccount,error:updateError}=await query.select('id,name,color,owner_id,updated_at,revision').maybeSingle();
    // The database allows one budget of each name per owner.
    if (updateError?.code === '23505') return budgetProblem('name');
    if (!updateError && !updatedAccount && guard.revision) return staleRowResponse();

    if (updateError) {
      console.error('Error updating budget account:', updateError);
      throw updateError;
    }

    return NextResponse.json({
      success: true,
      account: updatedAccount,
    });
  } catch (error: any) {
    console.error('Error updating budget account:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json(
      { error: 'Couldn’t update the budget' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/budget-accounts/[id]
 * Delete a budget account (soft delete)
 * Only account owners can delete their accounts
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser();
    const { id } = await params;
    const accountId = parseInt(id);

    if (isNaN(accountId)) {
      return NextResponse.json(
        { error: 'Invalid budget ID' },
        { status: 400 }
      );
    }

    // Verify user is the account owner
    const { data: account, error: accountError } = await supabase
      .from('budget_accounts')
      .select('owner_id, name')
      .eq('id', accountId)
      .is('deleted_at', null)
      .single();

    if (accountError || !account) {
      return NextResponse.json(
        { error: 'Budget not found' },
        { status: 404 }
      );
    }

    if (account.owner_id !== user.id) {
      return NextResponse.json(
        { error: 'Only budget owners can delete a budget' },
        { status: 403 }
      );
    }

    // Get count of ALL accounts for this user BEFORE deletion
    // This includes the account being deleted
    const { count: ownedCountBefore } = await supabase
      .from('budget_accounts')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', user.id)
      .is('deleted_at', null);

    // Count shared accounts (where user is a member, not owner)
    const { data: sharedAccounts } = await supabase
      .from('account_users')
      .select('account_id, budget_accounts!inner(owner_id, deleted_at)')
      .eq('user_id', user.id)
      .eq('status', 'active');

    // Filter out accounts where user is the owner (already counted above) and non-deleted accounts
    const sharedCount = sharedAccounts?.filter(
      (au: any) => au.budget_accounts?.owner_id !== user.id && !au.budget_accounts?.deleted_at
    ).length || 0;

    const totalAccountsBefore = (ownedCountBefore || 0) + sharedCount;
    const isOnlyAccount = totalAccountsBefore === 1; // This is the only account if total is 1
    const remainingAccounts = totalAccountsBefore - 1; // After deletion

    // Soft delete the budget account by setting deleted_at
    const guard=rowPrecondition(await optionalDeleteBody(request),await getActiveAccountId());
    if (guard.response) return guard.response;
    let query=supabase.from('budget_accounts').update({deleted_at:new Date().toISOString()}).eq('id',accountId).eq('owner_id',user.id).is('deleted_at',null);
    if(guard.revision) query=query.eq('revision',guard.revision);
    const {data:deleted,error:deleteError}=await query.select('id');
    if (!deleteError && !deleted?.length && guard.revision) return staleRowResponse();

    if (deleteError) {
      console.error('Error deleting budget account:', deleteError);
      throw deleteError;
    }

    // Remove all account_users entries for this account
    // Use service role client to bypass RLS since owners can't delete their own entry via regular policies
    const serviceRoleSupabase = createServiceRoleClient();
    const { error: removeUsersError } = await serviceRoleSupabase
      .from('account_users')
      .delete()
      .eq('account_id', accountId);

    if (removeUsersError) {
      console.error('Error removing account users:', removeUsersError);
      // This is critical - if we can't remove account_users, the user won't be able to delete their account
      // Throw error to prevent inconsistent state
      throw removeUsersError;
    }

    // The database already stopped everything that ran for this budget. Bank connections also have to be
    // ended with the bank provider. The bank worker tries again if that fails now.
    await finishDisconnects([accountId]).catch(() => console.error('Bank connections will be ended later for budget', accountId));

    return NextResponse.json({
      success: true,
      message: 'Budget deleted',
      isOnlyAccount,
      remainingAccounts: remainingAccounts,
    });
  } catch (error: any) {
    console.error('Error deleting budget account:', error);
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json(
      { error: 'Couldn’t delete the budget' },
      { status: 500 }
    );
  }
}
