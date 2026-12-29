import { freshFetch as fetch } from "./view-freshness";
import { resourceRefresh } from "./resource-refresh";
import type { BudgetColor } from "./budget-colors";
/**
 * Shared client-side cache for budget accounts API calls
 * Prevents duplicate calls from AccountSwitcher and AccountSelectionGuard
 */

export interface BudgetEntry {
  accountId: number;
  accountPublicId: string;
  accountName: string;
  color: BudgetColor;
  role: 'owner' | 'editor' | 'viewer';
  isOwner: boolean;
  revision: string;
}
/** One this person deleted and can still bring back. */
export interface DeletedEntry { id: number; name: string; color: BudgetColor; deletedAt: string }
export interface BudgetAccountsData {
  userId: string;
  accounts: BudgetEntry[];
  activeAccountId: number | null;
  /** Opens after signing in, and on a new device. */
  defaultAccountId: number | null;
  hasOwnAccount: boolean;
  isAdmin: boolean;
}

interface CacheEntry {
  data: BudgetAccountsData | null;
  timestamp: number;
  promise: Promise<BudgetAccountsData> | null;
}

let cache: CacheEntry = {
  data: null,
  timestamp: 0,
  promise: null,
};

let version = 0, generation = 0;
const CACHE_TTL = 5000; // 5 seconds

/**
 * Fetch budget accounts with caching to prevent duplicate calls
 */
export async function fetchBudgetAccounts(): Promise<BudgetAccountsData> {
  const currentVersion = resourceRefresh.snapshot(["settings"]);
  if (version !== currentVersion) { version=currentVersion; clearBudgetAccountsCache(); }
  const now = Date.now();

  // Check cache first
  if (cache.data && (now - cache.timestamp) < CACHE_TTL) {
    return cache.data;
  }

  // If there's an ongoing request, wait for it
  if (cache.promise) {
    try {
      const result = await cache.promise;
      // Check cache again after waiting (it might have been updated)
      if (cache.data && (now - cache.timestamp) < CACHE_TTL) {
        return cache.data;
      }
      return result;
    } catch (error) {
      // If cached promise failed, continue to make a new request
    }
  }

  // Make the fetch request
  const requestGeneration = generation;
  const fetchPromise = fetch('/api/budget-accounts')
    .then(async (response) => {
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const errorMessage = errorData.error || 'Couldn’t load your budgets';
        
        // If unauthorized, redirect to login
        if (response.status === 401) {
          window.location.href = '/login';
          throw new Error('Unauthorized');
        }
        
        throw new Error(errorMessage);
      }
      const data = await response.json();
      const result: BudgetAccountsData = {
        userId: data.userId,
        accounts: data.accounts || [],
        activeAccountId: data.activeAccountId,
        defaultAccountId: data.defaultAccountId ?? null,
        hasOwnAccount: data.hasOwnAccount || false,
        isAdmin: data.isAdmin || false,
      };

      // Update cache
      if (generation === requestGeneration) cache = {
        data: result,
        timestamp: Date.now(),
        promise: null,
      };

      return result;
    })
    .catch((error) => {
      if (generation === requestGeneration) cache.promise = null;
      throw error;
    });

  cache.promise = fetchPromise;
  return fetchPromise;
}

/** Something about the budgets changed here. Every list of them on the page loads again. */
export function budgetsChanged(): void {
  clearBudgetAccountsCache();
  window.dispatchEvent(new Event('accountRenamed'));
}

/**
 * Clear the cache (useful after account switching)
 */
export function clearBudgetAccountsCache(): void {
  generation++;
  cache = {
    data: null,
    timestamp: 0,
    promise: null,
  };
}
