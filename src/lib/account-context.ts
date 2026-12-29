import { getAuthenticatedUser } from './supabase-queries';
import { getExternalApiAccountOverride } from './external-api-overrides';
import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import type { BudgetColor } from './budget-colors';
import { TAB_BUDGET_HEADER } from './tab-budget';

export interface AccountMembership {
  accountId: number;
  accountPublicId: string;
  role: 'owner' | 'editor' | 'viewer';
  accountName: string;
  color: BudgetColor;
  revision?: string;
  isOwner: boolean;
}

const ACTIVE_ACCOUNT_COOKIE = 'active_account_id';

// Every lookup here throws when the database can't answer. "We couldn't check" must never look like "you have none".

/** Whether the signed-in person owns this budget or is an active member of it. */
export async function userHasAccountAccess(accountId: number): Promise<boolean> {
  const { supabase, user } = await getAuthenticatedUser();
  const { data: account, error } = await supabase
    .from('budget_accounts')
    .select('id, owner_id')
    .eq('id', accountId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  if (!account) return false;
  if (account.owner_id === user.id) return true;

  const { count, error: memberError } = await supabase
    .from('account_users')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('user_id', user.id)
    .eq('status', 'active');
  if (memberError) throw memberError;
  return !!count;
}

const readBudgetId = (value: string) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;

/** The budget named by the browser tab, or null when the request names none. */
async function requestedBudget(): Promise<string | null> {
  try {
    return (await headers()).get(TAB_BUDGET_HEADER);
  } catch {
    return null; // Not in a request.
  }
}

/** The tab named a budget this person can't open. It gets no budget, never a different one. */
export async function tabBudgetUnavailable(): Promise<boolean> {
  return (await requestedBudget()) !== null && (await getActiveAccountId()) === null;
}

/**
 * The budget this request is for: the API key's, else the one the browser tab named, else the
 * cookie's, else the person's default. Uses React's cache() so a request looks it up once.
 */
export const getActiveAccountId = cache(async (): Promise<number | null> => {
  const accountOverride = getExternalApiAccountOverride();
  if (accountOverride !== null) {
    return accountOverride;
  }

  await getAuthenticatedUser();

  const requested = await requestedBudget();
  if (requested !== null) {
    const id = readBudgetId(requested);
    return id !== null && (await userHasAccountAccess(id)) ? id : null;
  }

  let saved: string | undefined;
  try {
    saved = (await cookies()).get(ACTIVE_ACCOUNT_COOKIE)?.value;
  } catch {
    // Not in a request.
  }
  const id = saved ? readBudgetId(saved) : null;
  if (id !== null && (await userHasAccountAccess(id))) return id;

  return defaultBudgetId();
});

/**
 * The budget to open when nothing else says: the one this person chose, else the oldest they own,
 * else the oldest shared with them. It never makes a budget. Signing up and the "New budget" button do that.
 */
export const defaultBudgetId = cache(async (): Promise<number | null> => {
  const { supabase, user } = await getAuthenticatedUser();

  const { data: profile, error: profileError } = await supabase
    .from('user_profiles')
    .select('default_budget_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  const chosen: number | null = profile?.default_budget_id ?? null;
  if (chosen !== null && (await userHasAccountAccess(chosen))) return chosen;

  const { data: owned, error: ownedError } = await supabase
    .from('budget_accounts')
    .select('id')
    .eq('owner_id', user.id)
    .is('deleted_at', null)
    .order('id', { ascending: true })
    .limit(1);
  if (ownedError) throw ownedError;
  if (owned.length) return owned[0].id;

  const { data: shared, error: sharedError } = await supabase
    .from('account_users')
    .select('account_id, budget_accounts!inner(id)')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .is('budget_accounts.deleted_at', null)
    .order('account_id', { ascending: true })
    .limit(1);
  if (sharedError) throw sharedError;
  return shared[0]?.account_id ?? null;
});

/** Remembers the budget this device opened last. Check first that the person can open it. */
export async function rememberBudget(accountId: number): Promise<void> {
  (await cookies()).set(ACTIVE_ACCOUNT_COOKIE, accountId.toString(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 365, // 1 year
  });
}

/** After signing out, the next person to sign in here starts in their own default budget. */
export async function forgetBudget(): Promise<void> {
  (await cookies()).delete(ACTIVE_ACCOUNT_COOKIE);
}

/**
 * Get all accounts the user belongs to
 */
export async function getUserAccounts(): Promise<AccountMembership[]> {
  const { supabase, user } = await getAuthenticatedUser();
  
  // Get owned accounts first (owners might not be in account_users). Oldest first, so the menu never changes order.
  const { data: ownedAccounts, error: ownedError } = await supabase
    .from('budget_accounts')
    .select('id, public_id, name, color, owner_id, revision')
    .eq('owner_id', user.id)
    .is('deleted_at', null)
    .order('id', { ascending: true });
  if (ownedError) throw ownedError;
  
  // Get account_users entries for this user
  const { data: accountUsers, error: usersError } = await supabase
    .from('account_users')
    .select('account_id, role')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .order('account_id', { ascending: true });
  if (usersError) throw usersError;
  
  const memberships: AccountMembership[] = [];
  const ownedAccountIds = new Set<number>();
  
  // Add owned accounts first
  if (ownedAccounts && ownedAccounts.length > 0) {
    for (const account of ownedAccounts) {
      ownedAccountIds.add(account.id);
      memberships.push({
        accountId: account.id,
        accountPublicId: account.public_id,
        role: 'owner',
        revision: account.revision,
        accountName: account.name || 'My Budget',
        color: account.color,
        isOwner: true,
      });
    }
  }
  
  // Add shared accounts (where user is a member but not owner)
  // Optimize: Fetch all account details in a single query instead of N queries
  if (accountUsers && accountUsers.length > 0) {
    const sharedAccountIds = accountUsers
      .map(au => au.account_id)
      .filter(id => !ownedAccountIds.has(id));
    
    if (sharedAccountIds.length > 0) {
      // Fetch all shared account details in one query
      const { data: sharedAccounts, error: sharedError } = await supabase
        .from('budget_accounts')
        .select('id, public_id, name, color, owner_id, revision')
        .in('id', sharedAccountIds)
        .is('deleted_at', null);
      if (sharedError) throw sharedError;
      
      // Create a map for quick lookup
      const accountMap = new Map<number, { id: number; public_id: string; name: string | null; color: BudgetColor; owner_id: string; revision: string }>();
      sharedAccounts.forEach(account => {
        accountMap.set(account.id, account);
      });
      
      // Add shared accounts to memberships
      for (const au of accountUsers) {
        // Skip if already added as owned account
        if (ownedAccountIds.has(au.account_id)) {
          continue;
        }
        
        const account = accountMap.get(au.account_id);
        if (account) {
          memberships.push({
            accountId: au.account_id,
            accountPublicId: account.public_id,
            role: au.role as 'owner' | 'editor' | 'viewer',
            revision: account.revision,
            accountName: account.name || 'Unknown budget',
            color: account.color,
            isOwner: account.owner_id === user.id,
          });
        }
      }
    }
  }
  
  return memberships;
}

/**
 * Check if user owns any accounts
 */
export async function userHasOwnAccount(): Promise<boolean> {
  const { supabase, user } = await getAuthenticatedUser();
  
  const { count, error } = await supabase
    .from('budget_accounts')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', user.id)
    .is('deleted_at', null);
  if (error) throw error;
  
  return (count || 0) > 0;
}

/**
 * Get account details by ID
 */
export async function getAccountById(accountId: number): Promise<{
  id: number;
  name: string;
  owner_id: string;
  created_at: string;
  updated_at: string;
} | null> {
  const { supabase } = await getAuthenticatedUser();
  
  const { data, error } = await supabase
    .from('budget_accounts')
    .select('*')
    .eq('id', accountId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  
  return data;
}

/**
 * Check if user has write access to an account
 */
export async function userHasAccountWriteAccess(accountId: number): Promise<boolean> {
  const { supabase, user } = await getAuthenticatedUser();
  
  // Check if user is owner
  const { data: account, error } = await supabase
    .from('budget_accounts')
    .select('id')
    .eq('id', accountId)
    .eq('owner_id', user.id)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  
  if (account) return true;
  
  // Check if user is editor or owner
  const { data: member, error: memberError } = await supabase
    .from('account_users')
    .select('role')
    .eq('account_id', accountId)
    .eq('user_id', user.id)
    .eq('status', 'active')
    .in('role', ['owner', 'editor'])
    .maybeSingle();
  if (memberError) throw memberError;
  
  return !!member;
}
