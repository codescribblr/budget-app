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

/** Whether the signed-in person owns this budget or is an active member of it. */
export async function userHasAccountAccess(accountId: number): Promise<boolean> {
  const { supabase, user } = await getAuthenticatedUser();
  const { data: account } = await supabase
    .from('budget_accounts')
    .select('id, owner_id')
    .eq('id', accountId)
    .is('deleted_at', null)
    .maybeSingle();
  if (!account) return false;
  if (account.owner_id === user.id) return true;

  const { count } = await supabase
    .from('account_users')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('user_id', user.id)
    .eq('status', 'active');
  return !!count;
}

const readBudgetId = (value: string) => /^[1-9]\d*$/.test(value) ? Number(value) : null;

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

  const { supabase, user } = await getAuthenticatedUser();

  const requested = await requestedBudget();
  if (requested !== null) {
    const id = readBudgetId(requested);
    return id !== null && (await userHasAccountAccess(id)) ? id : null;
  }

  try {
    const saved = (await cookies()).get(ACTIVE_ACCOUNT_COOKIE)?.value;
    const id = saved ? readBudgetId(saved) : null;
    if (id !== null && (await userHasAccountAccess(id))) return id;
  } catch {
    // Cookie not available, continue to fallback
  }

  return defaultBudgetId();
});

/**
 * The budget to open when nothing else says: the one this person chose, else the oldest they own,
 * else the oldest shared with them. It never makes a budget. Signing up and the "New budget" button do that.
 */
export const defaultBudgetId = cache(async (): Promise<number | null> => {
  const { supabase, user } = await getAuthenticatedUser();

  const { data: profile } = await supabase
    .from('user_profiles')
    .select('default_budget_id')
    .eq('user_id', user.id)
    .maybeSingle();
  const chosen: number | null = profile?.default_budget_id ?? null;
  if (chosen !== null && (await userHasAccountAccess(chosen))) return chosen;

  const { data: owned } = await supabase
    .from('budget_accounts')
    .select('id')
    .eq('owner_id', user.id)
    .is('deleted_at', null)
    .order('id', { ascending: true })
    .limit(1);
  if (owned?.length) return owned[0].id;

  const { data: shared } = await supabase
    .from('account_users')
    .select('account_id, role')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .order('account_id', { ascending: true })
    .limit(1);
  return shared?.[0]?.account_id ?? null;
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
  
  // Get owned accounts first (owners might not be in account_users)
  const { data: ownedAccounts } = await supabase
    .from('budget_accounts')
    .select('id, public_id, name, color, owner_id, revision')
    .eq('owner_id', user.id)
    .is('deleted_at', null);
  
  // Get account_users entries for this user
  const { data: accountUsers } = await supabase
    .from('account_users')
    .select('account_id, role')
    .eq('user_id', user.id)
    .eq('status', 'active');
  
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
      const { data: sharedAccounts } = await supabase
        .from('budget_accounts')
        .select('id, public_id, name, color, owner_id, revision')
        .in('id', sharedAccountIds)
        .is('deleted_at', null);
      
      // Create a map for quick lookup
      const accountMap = new Map<number, { id: number; public_id: string; name: string | null; color: BudgetColor; owner_id: string; revision: string }>();
      sharedAccounts?.forEach(account => {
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
  
  const { count } = await supabase
    .from('budget_accounts')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', user.id)
    .is('deleted_at', null);
  
  return (count || 0) > 0;
}

/**
 * Get total count of accounts user belongs to (owned + shared)
 */
export async function getUserAccountCount(): Promise<number> {
  const { supabase, user } = await getAuthenticatedUser();
  
  // Count owned accounts
  const { count: ownedCount } = await supabase
    .from('budget_accounts')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', user.id)
    .is('deleted_at', null);
  
  // Count shared accounts
  const { count: sharedCount } = await supabase
    .from('account_users')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('status', 'active');
  
  return (ownedCount || 0) + (sharedCount || 0);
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
    .single();
  
  if (error || !data) return null;
  
  return data;
}

/**
 * Check if user has write access to an account
 */
export async function userHasAccountWriteAccess(accountId: number): Promise<boolean> {
  const { supabase, user } = await getAuthenticatedUser();
  
  // Check if user is owner
  const { data: account } = await supabase
    .from('budget_accounts')
    .select('id')
    .eq('id', accountId)
    .eq('owner_id', user.id)
    .is('deleted_at', null)
    .single();
  
  if (account) return true;
  
  // Check if user is editor or owner
  const { data: member } = await supabase
    .from('account_users')
    .select('role')
    .eq('account_id', accountId)
    .eq('user_id', user.id)
    .eq('status', 'active')
    .in('role', ['owner', 'editor'])
    .single();
  
  return !!member;
}
