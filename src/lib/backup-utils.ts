import { getAuthenticatedUser } from './supabase-queries';
import { getActiveAccountId, userHasAccountWriteAccess, userHasOwnAccount } from './account-context';
import { createServiceRoleClient } from './supabase/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type BackupDataType,
  BACKUP_DATA_TYPES,
  BACKUP_DATA_TYPE_INFO,
  filterBackupDataByTypes,
  getTypesPresentInBackup,
  isFullBackupSelection,
  resolveBackupTypeSelection,
  validateImportSelection,
} from './backup-data-types';
import { deleteSelectedBackupDataTypes } from './backup-selective-delete';
import { backUpCharges, restoreCharges, type ChargeBackup } from './recurring-charges/store';
import { exportPlaid, openBackup, restorePlaid } from './plaid/backup';
import { restoreImportSource, archivedImportFileName } from './automatic-imports/archive';
import { chunkValues } from './supabase/fetch-all-pages';
import { restoreCategoryReview, restoredIds } from './import/restore-review';
import { AsyncLocalStorage } from 'node:async_hooks';

export type { BackupDataType };
export {
  BACKUP_DATA_TYPES,
  BACKUP_DATA_TYPE_INFO,
  BACKUP_TYPE_DEPENDENCIES,
  getAutoIncludedTypes,
  getBackupRecordCount,
  getTypesPresentInBackup,
  isBackupDataType,
  isFullBackupSelection,
  listBackupDataTypesForApi,
  resolveBackupTypeSelection,
  toggleBackupTypeSelection,
  validateImportSelection,
} from './backup-data-types';

export interface ExportOptions {
  /** When omitted, exports all data types (full backup). */
  selectedTypes?: BackupDataType[];
}

export interface ImportOptions {
  /** When omitted, imports all types present in the backup (full restore). */
  selectedTypes?: BackupDataType[];
}

type BackupOperationContext = {
  supabase: SupabaseClient;
  userId: string;
  accountId: number;
};

// API-key operations must never lend their service-role account to an
// overlapping cookie-authenticated request in the same Node process.
const backupOperationContext = new AsyncLocalStorage<BackupOperationContext>();

export async function exportAccountDataForAccount(
  accountId: number,
  createdByUserId: string
): Promise<AccountBackupData> {
  return backupOperationContext.run({
    supabase: createServiceRoleClient(),
    userId: createdByUserId,
    accountId,
  }, () => exportAccountData());
}

export async function importAccountDataForAccount(
  accountId: number,
  userId: string,
  backupData: UserBackupData | AccountBackupData
): Promise<void> {
  return backupOperationContext.run({
    supabase: createServiceRoleClient(),
    userId,
    accountId,
  }, () => importUserDataFromFile(backupData as UserBackupData));
}

export interface AccountBackupData {
  version: string; // "2.0" for account-based backups
  created_at: string;
  created_by: string; // User ID of account owner who created backup
  
  // Account structure
  account: {
    id: number;
    name: string;
    owner_id: string;
    created_at: string;
    updated_at: string;
  };
  
  // Collaborators
  account_users: Array<{
    user_id: string;
    role: 'owner' | 'editor' | 'viewer';
    status: 'active' | 'invited' | 'removed';
    invited_by: string | null;
    invited_at: string;
    accepted_at: string | null;
  }>;
  
  // Pending invitations
  account_invitations: Array<{
    email: string;
    role: 'editor' | 'viewer';
    token: string;
    invited_by: string;
    expires_at: string;
  }>;
  
  // Account data (all filtered by account_id)
  accounts: any[];
  categories: any[];
  credit_cards: any[];
  loans?: any[];
  non_cash_assets?: any[];
  transactions: any[];
  transaction_splits: any[];
  imported_transactions: any[];
  imported_transaction_links: any[];
  merchant_groups: any[];
  merchant_mappings: any[];
  merchant_category_rules: any[];
  pending_checks: any[];
  income_settings: any[];
  income_streams?: any[];
  pre_tax_deductions: any[];
  settings: any[];
  goals?: any[];
  csv_import_templates?: any[];
  category_monthly_funding?: any[];
  user_feature_flags?: any[]; // User-specific, not account-specific
  ai_conversations?: any[];
  duplicate_group_reviews?: any[];
  automatic_import_setups?: any[];
  plaid_connections?: string[];
  queued_imports?: any[];
  tags?: any[];
  transaction_tags?: any[];
  tag_rules?: any[];
  recurring_transactions?: any[];
  recurring_transaction_matches?: any[];
  recurring_charges?: ChargeBackup[];
  notifications?: any[];
  category_balance_audit?: any[];
  account_balance_audit?: any[];
  credit_card_balance_audit?: any[];
  loan_balance_audit?: any[];
  asset_value_audit?: any[];
  net_worth_snapshots?: any[];
  /** Data types included in a selective export (v2.4+). */
  included_types?: BackupDataType[];
}

// Legacy interface for backward compatibility
export interface UserBackupData {
  version: string;
  created_at: string;
  accounts: any[];
  categories: any[];
  credit_cards: any[];
  loans?: any[];
  non_cash_assets?: any[];
  transactions: any[];
  transaction_splits: any[];
  imported_transactions: any[];
  imported_transaction_links: any[];
  merchant_groups: any[];
  merchant_mappings: any[];
  merchant_category_rules: any[];
  pending_checks: any[];
  income_settings: any[];
  income_streams?: any[];
  pre_tax_deductions: any[];
  settings: any[];
  goals?: any[];
  csv_import_templates?: any[];
  category_monthly_funding?: any[];
  user_feature_flags?: any[];
  ai_conversations?: any[];
  duplicate_group_reviews?: any[];
  automatic_import_setups?: any[];
  plaid_connections?: string[];
  queued_imports?: any[];
  tags?: any[];
  transaction_tags?: any[];
  tag_rules?: any[];
  recurring_transactions?: any[];
  recurring_transaction_matches?: any[];
  recurring_charges?: ChargeBackup[];
  notifications?: any[];
  category_balance_audit?: any[];
  account_balance_audit?: any[];
  credit_card_balance_audit?: any[];
  loan_balance_audit?: any[];
  asset_value_audit?: any[];
  net_worth_snapshots?: any[];
  /** Data types included in a selective export (v2.4+). */
  included_types?: BackupDataType[];
}

/**
 * Export all account data to a JSON backup (account-based)
 * Only account owners can create backups
 */
export async function exportAccountData(options?: ExportOptions): Promise<AccountBackupData> {
  let supabase: SupabaseClient;
  let user: { id: string };
  let accountId: number;

  const operationContext = backupOperationContext.getStore();
  if (operationContext) {
    supabase = operationContext.supabase;
    user = { id: operationContext.userId };
    accountId = operationContext.accountId;
  } else {
    const auth = await getAuthenticatedUser();
    supabase = auth.supabase;
    user = auth.user;
    const activeAccountId = await getActiveAccountId();
    if (!activeAccountId) throw new Error('No budget is open');
    accountId = activeAccountId;

    // Verify user has write access (owners and editors can create backups)
    const hasWriteAccess = await userHasAccountWriteAccess(accountId);
    if (!hasWriteAccess) {
      throw new Error('Unauthorized: Only budget owners and editors can create backups');
    }
  }

  // Fetch account structure
  const { data: account, error: accountError } = await supabase
    .from('budget_accounts')
    .select('*')
    .eq('id', accountId)
    .single();

  if (accountError || !account) {
    throw new Error('Budget not found');
  }

  // Capture cursors before reading queued rows so a concurrent sync can safely replay.
  const plaidConnections = await exportPlaid(accountId, account.owner_id);

  // Fetch collaborators
  const { data: accountUsers, error: usersError } = await supabase
    .from('account_users')
    .select('*')
    .eq('account_id', accountId);

  if (usersError) throw usersError;

  // Fetch pending invitations
  const { data: invitations, error: invitationsError } = await supabase
    .from('account_invitations')
    .select('*')
    .eq('account_id', accountId)
    .is('accepted_at', null);

  if (invitationsError) throw invitationsError;

  // Helper function to fetch all records with pagination (Supabase default limit is 1000)
  async function fetchAllRecords<T>(
    queryBuilder: (limit: number, offset: number) => any,
    batchSize: number = 1000
  ): Promise<T[]> {
    const allRecords: T[] = [];
    let offset = 0;
    let hasMore = true;

    while (hasMore) {
      const query = queryBuilder(batchSize, offset);
      const { data, error } = await query;
      if (error) throw error;
      
      if (data && data.length > 0) {
        allRecords.push(...data);
        offset += batchSize;
        hasMore = data.length === batchSize; // If we got a full batch, there might be more
      } else {
        hasMore = false;
      }
    }

    return allRecords;
  }

  // Helper function to safely fetch records from a table that might not exist
  async function fetchAllRecordsSafe<T>(
    queryBuilder: (limit: number, offset: number) => any,
    tableName: string,
    batchSize: number = 1000
  ): Promise<T[]> {
    try {
      return await fetchAllRecords(queryBuilder, batchSize);
    } catch (error: any) {
      // If table doesn't exist, return empty array (for backward compatibility)
      if (error?.message?.includes('Could not find the table') || 
          error?.message?.includes('does not exist') ||
          error?.code === 'PGRST204') {
        console.warn(`[Export] Table '${tableName}' does not exist, skipping (this is OK for older schemas)`);
        return [];
      }
      throw error;
    }
  }

  // Fetch all account data (filtered by account_id)
  // Use pagination for tables that might have >1000 records (Supabase default limit)
  const [
    accounts,
    categories,
    credit_cards,
    loans,
    non_cash_assets,
    transactions,
    transaction_splits,
    imported_transactions,
    imported_transaction_links,
    merchant_groups,
    merchant_mappings,
    merchant_category_rules,
    pending_checks,
    income_settings,
    income_streams,
    pre_tax_deductions,
    settings,
    goals,
    csv_import_templates,
    category_monthly_funding,
    user_feature_flags,
    ai_conversations,
    duplicate_group_reviews,
    automatic_import_setups,
    queued_imports,
    tags,
    transaction_tags,
    tag_rules,
    recurring_transactions,
    recurring_transaction_matches,
    notifications,
    category_balance_audit,
    account_balance_audit,
    credit_card_balance_audit,
    loan_balance_audit,
    asset_value_audit,
    net_worth_snapshots,
  ] = await Promise.all([
    fetchAllRecords((limit, offset) => supabase.from('accounts').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('categories').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('credit_cards').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('loans').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecordsSafe((limit, offset) => supabase.from('non_cash_assets').select('*').eq('account_id', accountId).range(offset, offset + limit - 1), 'non_cash_assets'),
    fetchAllRecords((limit, offset) => supabase.from('transactions').select('*').eq('budget_account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase
      .from('transaction_splits')
      .select('*, transactions!inner(budget_account_id)')
      .eq('transactions.budget_account_id', accountId)
      .range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('imported_transactions').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    // Imported transaction links: ensure both imported_transaction and transaction belong to this account
    // When importing to a new account, account_id fields are remapped, but the link IDs are remapped via maps
    fetchAllRecords((limit, offset) => supabase
      .from('imported_transaction_links')
      .select('*, imported_transactions!inner(account_id), transactions!inner(budget_account_id)')
      .eq('imported_transactions.account_id', accountId)
      .eq('transactions.budget_account_id', accountId)
      .range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('merchant_groups').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('merchant_mappings').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('merchant_category_rules').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('pending_checks').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecordsSafe((limit, offset) => supabase.from('income_settings').select('*').eq('account_id', accountId).range(offset, offset + limit - 1), 'income_settings'),
    fetchAllRecordsSafe((limit, offset) => supabase.from('income_streams').select('*').eq('account_id', accountId).range(offset, offset + limit - 1), 'income_streams'),
    fetchAllRecordsSafe((limit, offset) => supabase.from('pre_tax_deductions').select('*').eq('account_id', accountId).range(offset, offset + limit - 1), 'pre_tax_deductions'),
    fetchAllRecords((limit, offset) => supabase.from('settings').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('goals').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('csv_import_templates').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('category_monthly_funding').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('user_feature_flags').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('ai_conversations').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('duplicate_group_reviews').select('*').eq('budget_account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('automatic_import_setups').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('queued_imports').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('tags').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase
      .from('transaction_tags')
      .select('*, transactions!inner(budget_account_id)')
      .eq('transactions.budget_account_id', accountId)
      .range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('tag_rules').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('recurring_transactions').select('*').eq('budget_account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase
      .from('recurring_transaction_matches')
      .select('*, recurring_transactions!inner(budget_account_id)')
      .eq('recurring_transactions.budget_account_id', accountId)
      .range(offset, offset + limit - 1)),
    // Only export account-scoped notifications (budget_account_id IS NOT NULL)
    // User-level notifications (budget_account_id IS NULL) are not included in account backups
    // An API key can read every member's, so ask only for this person's
    fetchAllRecords((limit, offset) => supabase.from('notifications').select('*').eq('budget_account_id', accountId).eq('user_id', user.id).range(offset, offset + limit - 1)),
    fetchAllRecords((limit, offset) => supabase.from('category_balance_audit').select('*').eq('account_id', accountId).range(offset, offset + limit - 1)),
    fetchAllRecordsSafe((limit, offset) => supabase.from('account_balance_audit').select('*').eq('budget_account_id', accountId).range(offset, offset + limit - 1), 'account_balance_audit'),
    fetchAllRecordsSafe((limit, offset) => supabase.from('credit_card_balance_audit').select('*').eq('budget_account_id', accountId).range(offset, offset + limit - 1), 'credit_card_balance_audit'),
    fetchAllRecordsSafe((limit, offset) => supabase.from('loan_balance_audit').select('*').eq('budget_account_id', accountId).range(offset, offset + limit - 1), 'loan_balance_audit'),
    fetchAllRecordsSafe((limit, offset) => supabase.from('asset_value_audit').select('*').eq('budget_account_id', accountId).range(offset, offset + limit - 1), 'asset_value_audit'),
    fetchAllRecordsSafe((limit, offset) => supabase.from('net_worth_snapshots').select('*').eq('budget_account_id', accountId).range(offset, offset + limit - 1), 'net_worth_snapshots'),
  ]);

  // Validate data integrity: ensure all referenced transactions exist
  const transactionIds = new Set(transactions.map((t: any) => t.id));
  const importedTransactionIds = new Set(imported_transactions.map((t: any) => t.id));
  
  // Filter out any links that reference non-existent transactions (data integrity check)
  const validImportedTransactionLinks = imported_transaction_links.filter((link: any) => {
    const hasValidImportedTransaction = link.imported_transaction_id && importedTransactionIds.has(link.imported_transaction_id);
    const hasValidTransaction = link.transaction_id && transactionIds.has(link.transaction_id);
    
    if (!hasValidImportedTransaction || !hasValidTransaction) {
      console.warn(`[Export] Filtering out invalid link: imported_transaction_id=${link.imported_transaction_id} (exists: ${hasValidImportedTransaction}), transaction_id=${link.transaction_id} (exists: ${hasValidTransaction})`);
      return false;
    }
    return true;
  });

  if (imported_transaction_links.length !== validImportedTransactionLinks.length) {
    console.warn(`[Export] Filtered out ${imported_transaction_links.length - validImportedTransactionLinks.length} invalid imported_transaction_links`);
  }

  console.log(`[Export] Exported ${queued_imports.length} queued imports`);

  const fullBackup: AccountBackupData = {
    version: '2.4',
    created_at: new Date().toISOString(),
    created_by: user.id,
    account: {
      id: account.id,
      name: account.name,
      owner_id: account.owner_id,
      created_at: account.created_at,
      updated_at: account.updated_at,
    },
    account_users: (accountUsers || []).map((au: any) => ({
      user_id: au.user_id,
      role: au.role,
      status: au.status,
      invited_by: au.invited_by,
      invited_at: au.invited_at,
      accepted_at: au.accepted_at,
    })),
    account_invitations: (invitations || []).map((inv: any) => ({
      email: inv.email,
      role: inv.role,
      token: inv.token,
      invited_by: inv.invited_by,
      expires_at: inv.expires_at,
    })),
    accounts: accounts,
    categories: categories,
    credit_cards: credit_cards,
    loans: loans,
    non_cash_assets: non_cash_assets || [],
    transactions: transactions,
    transaction_splits: transaction_splits,
    imported_transactions: imported_transactions,
    imported_transaction_links: validImportedTransactionLinks,
    merchant_groups: merchant_groups,
    merchant_mappings: merchant_mappings,
    merchant_category_rules: merchant_category_rules,
    pending_checks: pending_checks,
    income_settings: income_settings,
    income_streams: income_streams || [],
    pre_tax_deductions: pre_tax_deductions,
    settings: settings,
    goals: goals,
    csv_import_templates: csv_import_templates,
    category_monthly_funding: category_monthly_funding,
    user_feature_flags: user_feature_flags,
    ai_conversations: ai_conversations,
    duplicate_group_reviews: duplicate_group_reviews,
    automatic_import_setups: automatic_import_setups,
    plaid_connections: plaidConnections,
    queued_imports: queued_imports,
    tags: tags,
    transaction_tags: transaction_tags,
    tag_rules: tag_rules,
    recurring_transactions: recurring_transactions,
    recurring_transaction_matches: recurring_transaction_matches,
    // The server keeps these, so its client reads them. Access was checked above.
    recurring_charges: await backUpCharges(createServiceRoleClient(), accountId, user.id),
    notifications: notifications,
    category_balance_audit: category_balance_audit,
    account_balance_audit: account_balance_audit,
    credit_card_balance_audit: credit_card_balance_audit,
    loan_balance_audit: loan_balance_audit,
    asset_value_audit: asset_value_audit,
    net_worth_snapshots: net_worth_snapshots,
  };

  if (!options?.selectedTypes || options.selectedTypes.length === 0) {
    return {
      ...fullBackup,
      included_types: [...BACKUP_DATA_TYPES],
    };
  }

  const resolvedTypes = resolveBackupTypeSelection(options.selectedTypes);
  return filterBackupDataByTypes(fullBackup, resolvedTypes);
}

/**
 * Export all user data to a JSON backup (legacy - for backward compatibility)
 * @deprecated Use exportAccountData instead
 */
export async function exportUserData(): Promise<UserBackupData> {
  // For backward compatibility, call exportAccountData and convert
  const accountData = await exportAccountData();
  
  return {
    version: accountData.version,
    created_at: accountData.created_at,
    accounts: accountData.accounts,
    categories: accountData.categories,
    credit_cards: accountData.credit_cards,
    loans: accountData.loans,
    non_cash_assets: accountData.non_cash_assets,
    transactions: accountData.transactions,
    transaction_splits: accountData.transaction_splits,
    imported_transactions: accountData.imported_transactions,
    imported_transaction_links: accountData.imported_transaction_links,
    merchant_groups: accountData.merchant_groups,
    merchant_mappings: accountData.merchant_mappings,
    merchant_category_rules: accountData.merchant_category_rules,
    pending_checks: accountData.pending_checks,
    income_settings: accountData.income_settings,
    income_streams: accountData.income_streams,
    pre_tax_deductions: accountData.pre_tax_deductions,
    settings: accountData.settings,
    goals: accountData.goals,
    csv_import_templates: accountData.csv_import_templates,
    category_monthly_funding: accountData.category_monthly_funding,
    user_feature_flags: accountData.user_feature_flags,
    ai_conversations: accountData.ai_conversations,
    duplicate_group_reviews: accountData.duplicate_group_reviews,
    automatic_import_setups: accountData.automatic_import_setups,
    plaid_connections: accountData.plaid_connections,
    queued_imports: accountData.queued_imports,
    tags: accountData.tags,
    transaction_tags: accountData.transaction_tags,
    tag_rules: accountData.tag_rules,
    recurring_transactions: accountData.recurring_transactions,
    recurring_transaction_matches: accountData.recurring_transaction_matches,
    recurring_charges: accountData.recurring_charges,
    notifications: accountData.notifications,
    category_balance_audit: accountData.category_balance_audit,
    account_balance_audit: accountData.account_balance_audit,
    credit_card_balance_audit: accountData.credit_card_balance_audit,
    loan_balance_audit: accountData.loan_balance_audit,
    asset_value_audit: accountData.asset_value_audit,
    net_worth_snapshots: accountData.net_worth_snapshots,
  };
}

async function loadValidGlobalMerchantIds(
  supabase: SupabaseClient,
  ids: number[]
): Promise<Set<number>> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) {
    return new Set();
  }

  const { data, error } = await supabase.from('global_merchants').select('id').in('id', uniqueIds);
  if (error) {
    console.warn('[Import] Could not validate global_merchant references, clearing links:', error);
    return new Set();
  }

  return new Set(data?.map((merchant) => merchant.id) ?? []);
}

function collectGlobalMerchantIdsFromBackup(backupData: UserBackupData): number[] {
  const ids: number[] = [];

  for (const group of backupData.merchant_groups ?? []) {
    if (group.global_merchant_id != null) {
      ids.push(group.global_merchant_id);
    }
  }

  for (const transaction of backupData.transactions ?? []) {
    if (transaction.merchant_override_id != null) {
      ids.push(transaction.merchant_override_id);
    }
  }

  return ids;
}

/**
 * Import user data from a JSON backup
 * This now uses the same ID remapping logic as importUserDataFromFile
 * to avoid ID conflicts when restoring backups
 * WARNING: This will DELETE all existing user data and replace it with the backup
 */
export async function importUserData(
  backupData: UserBackupData,
  options?: ImportOptions
): Promise<void> {
  // Use the same logic as file import to handle ID remapping
  // This prevents ID conflicts when restoring older backups
  await importUserDataFromFile(backupData, options);
}

/**
 * The saved notifications this person should get back. In a backup of this same
 * budget, another member's are left out. Undefined means the backup says nothing
 * about this person's, so the ones they have now should stay.
 */
function notificationsToRestore(saved: any[] | undefined, accountId: number, userId: string): any[] | undefined {
  const own = saved?.filter((notification) => notification.budget_account_id !== accountId || notification.user_id === userId);
  return saved?.length && !own?.length ? undefined : own;
}

/**
 * Import user data from an uploaded file backup
 * This remaps all user_id fields to the current authenticated user
 * and sets all account_id fields to the current active account
 * and remaps all IDs and foreign key references to avoid conflicts
 * WARNING: This will DELETE all existing account data and replace it with the backup
 */
export async function importUserDataFromFile(
  rawBackupData: UserBackupData,
  options?: ImportOptions
): Promise<void> {
  let supabase: SupabaseClient;
  let user: { id: string };
  let accountId: number;

  const operationContext = backupOperationContext.getStore();
  if (operationContext) {
    supabase = operationContext.supabase;
    user = { id: operationContext.userId };
    accountId = operationContext.accountId;
  } else {
    const auth = await getAuthenticatedUser();
    supabase = auth.supabase;
    user = auth.user;
    const activeAccountId = await getActiveAccountId();
    if (!activeAccountId) throw new Error('No budget is open');
    accountId = activeAccountId;
  }

  console.log('[Import] Starting import for user:', user.id, 'account:', accountId);

  const typesInFile = getTypesPresentInBackup(rawBackupData);
  const isSelectiveImport = Boolean(
    options?.selectedTypes && options.selectedTypes.length > 0
  );

  let backupData = rawBackupData;
  const validation = isSelectiveImport ? validateImportSelection(rawBackupData, options!.selectedTypes!) : null;
  const selection = validation?.resolvedTypes;
  const needsPlaid = !selection || selection.includes('plaid_connections');
  const capsule = needsPlaid ? rawBackupData.plaid_connections : undefined;
  let recovery: ReturnType<typeof openBackup> = null;
  if (capsule?.length) {
    const owner = await supabase.from('budget_accounts').select('owner_id').eq('id', accountId).single();
    if (owner.error || !owner.data) throw Error('Budget ownership could not be verified');
    // Authenticate the envelope before deleting or remapping budget data.
    recovery = openBackup(accountId, owner.data.owner_id, capsule);
  }

  if (validation) {
    if (!validation.valid) {
      const labels = validation.missingDependencies
        .map((type) => BACKUP_DATA_TYPE_INFO[type]?.label ?? type)
        .join(', ');
      throw new Error(
        `Cannot import selected data: this backup is missing required related data (${labels}). Include those types in the backup or import them together.`
      );
    }

    backupData = filterBackupDataByTypes(rawBackupData, validation.resolvedTypes);
    console.log('[Import] Selective import for types:', validation.resolvedTypes.join(', '));

    backupData.notifications = notificationsToRestore(backupData.notifications, accountId, user.id);
    const typesToDelete = new Set(validation.resolvedTypes);
    if (!backupData.notifications) typesToDelete.delete('notifications');
    await deleteSelectedBackupDataTypes(supabase, accountId, user.id, typesToDelete);
    console.log('[Import] Deleted existing data for selected types');
  } else {
  backupData = { ...rawBackupData, notifications: notificationsToRestore(rawBackupData.notifications, accountId, user.id) };
  // Step 1: Delete all existing account data (full restore)
  const { data: accountTransactions } = await supabase
    .from('transactions')
    .select('id')
    .eq('budget_account_id', accountId);

  const transactionIds = accountTransactions?.map(t => t.id) || [];

  const { data: accountImportedTransactions } = await supabase
    .from('imported_transactions')
    .select('id')
    .eq('account_id', accountId);

  const importedTransactionIds = accountImportedTransactions?.map(t => t.id) || [];

  if (transactionIds.length > 0) {
    await supabase.from('transaction_tags').delete().in('transaction_id', transactionIds);
    await supabase.from('transaction_splits').delete().in('transaction_id', transactionIds);
    await supabase.from('recurring_transaction_matches').delete().in('transaction_id', transactionIds);
  }

  if (importedTransactionIds.length > 0) {
    await supabase.from('imported_transaction_links').delete().in('imported_transaction_id', importedTransactionIds);
  }

  await supabase.from('tag_rules').delete().eq('account_id', accountId);
  await supabase.from('tags').delete().eq('account_id', accountId);
  // Only delete recurring_transactions if they exist in the backup (to avoid data loss with older backups)
  if (backupData.recurring_transactions !== undefined) {
    // Delete recurring_transaction_matches first (they reference recurring_transactions)
    const { data: recurringTransactions } = await supabase
      .from('recurring_transactions')
      .select('id')
      .eq('budget_account_id', accountId);
    const recurringTransactionIds = recurringTransactions?.map(rt => rt.id) || [];
    if (recurringTransactionIds.length > 0) {
      await supabase.from('recurring_transaction_matches').delete().in('recurring_transaction_id', recurringTransactionIds);
    }
    await supabase.from('recurring_transactions').delete().eq('budget_account_id', accountId);
  }
  // Only delete notifications if they exist in the backup (to avoid data loss with older backups)
  if (backupData.notifications !== undefined) {
    await supabase.from('notifications').delete().eq('budget_account_id', accountId).eq('user_id', user.id);
  }
  // Delete audit tables that reference transactions (before transactions are deleted)
  // Use safe deletion for backwards compatibility (tables may not exist in older schemas)
  try {
    await supabase.from('account_balance_audit').delete().eq('budget_account_id', accountId);
  } catch (error: any) {
    if (!error?.message?.includes('Could not find the table') && !error?.message?.includes('does not exist') && error?.code !== 'PGRST204') {
      throw error;
    }
  }
  try {
    await supabase.from('credit_card_balance_audit').delete().eq('budget_account_id', accountId);
  } catch (error: any) {
    if (!error?.message?.includes('Could not find the table') && !error?.message?.includes('does not exist') && error?.code !== 'PGRST204') {
      throw error;
    }
  }
  try {
    await supabase.from('loan_balance_audit').delete().eq('budget_account_id', accountId);
  } catch (error: any) {
    if (!error?.message?.includes('Could not find the table') && !error?.message?.includes('does not exist') && error?.code !== 'PGRST204') {
      throw error;
    }
  }
  try {
    await supabase.from('asset_value_audit').delete().eq('budget_account_id', accountId);
  } catch (error: any) {
    if (!error?.message?.includes('Could not find the table') && !error?.message?.includes('does not exist') && error?.code !== 'PGRST204') {
      throw error;
    }
  }
  try {
    await supabase.from('non_cash_assets').delete().eq('account_id', accountId);
  } catch (error: any) {
    if (!error?.message?.includes('Could not find the table') && !error?.message?.includes('does not exist') && error?.code !== 'PGRST204') {
      throw error;
    }
  }
  try {
    await supabase.from('net_worth_snapshots').delete().eq('budget_account_id', accountId);
  } catch (error: any) {
    if (!error?.message?.includes('Could not find the table') && !error?.message?.includes('does not exist') && error?.code !== 'PGRST204') {
      throw error;
    }
  }
  await supabase.from('transactions').delete().eq('budget_account_id', accountId);
  await supabase.from('imported_transactions').delete().eq('account_id', accountId);
  await supabase.from('merchant_category_rules').delete().eq('account_id', accountId);
  await supabase.from('merchant_mappings').delete().eq('account_id', accountId);
  await supabase.from('merchant_groups').delete().eq('account_id', accountId);
  await supabase.from('pending_checks').delete().eq('account_id', accountId);
  // pre_tax_deductions and income_settings tables may not exist (data stored in settings table)
  try {
    await supabase.from('pre_tax_deductions').delete().eq('account_id', accountId);
  } catch (error: any) {
    if (!error?.message?.includes('Could not find the table') && !error?.message?.includes('does not exist') && error?.code !== 'PGRST204') {
      throw error;
    }
  }
  try {
    await supabase.from('income_settings').delete().eq('account_id', accountId);
  } catch (error: any) {
    if (!error?.message?.includes('Could not find the table') && !error?.message?.includes('does not exist') && error?.code !== 'PGRST204') {
      throw error;
    }
  }
  try {
    await supabase.from('income_streams').delete().eq('account_id', accountId);
  } catch (error: any) {
    if (!error?.message?.includes('Could not find the table') && !error?.message?.includes('does not exist') && error?.code !== 'PGRST204') {
      throw error;
    }
  }
  await supabase.from('settings').delete().eq('account_id', accountId);
  await supabase.from('csv_import_templates').delete().eq('account_id', accountId);
  await supabase.from('goals').delete().eq('account_id', accountId);
  await supabase.from('loans').delete().eq('account_id', accountId);
  await supabase.from('credit_cards').delete().eq('account_id', accountId);
  await supabase.from('category_monthly_funding').delete().eq('account_id', accountId);
  await supabase.from('user_feature_flags').delete().eq('account_id', accountId);
  await supabase.from('ai_conversations').delete().eq('account_id', accountId);
  await supabase.from('duplicate_group_reviews').delete().eq('budget_account_id', accountId);
  await supabase.from('queued_imports').delete().eq('account_id', accountId);
  await supabase.from('automatic_import_setups').delete().eq('account_id', accountId);
  await supabase.from('category_balance_audit').delete().eq('account_id', accountId);
  await supabase.from('categories').delete().eq('account_id', accountId);
  await supabase.from('accounts').delete().eq('account_id', accountId);

  console.log('[Import] Deleted existing account data');
  }

  // Step 2: Insert data and build ID mappings (using batch inserts for performance)
  const accountIdMap = new Map<number, number>();
  const categoryIdMap = new Map<number, number>();
  const creditCardIdMap = new Map<number, number>();
  const loanIdMap = new Map<number, number>();
  const assetIdMap = new Map<number, number>();
  const transactionIdMap = new Map<number, number>();
  const transactionSplitIdMap = new Map<number, number>();
  const merchantGroupIdMap = new Map<number, number>();
  const importedTransactionIdMap = new Map<number, number>();
  const tagIdMap = new Map<number, number>();
  const recurringTransactionIdMap = new Map<number, number>();
  const csvImportTemplateIdMap = new Map<number, number>();
  const goalIdMap = new Map<number, number>();

  const validGlobalMerchantIds = await loadValidGlobalMerchantIds(
    supabase,
    collectGlobalMerchantIdsFromBackup(backupData)
  );

  // Insert accounts (batch)
  if (backupData.accounts && backupData.accounts.length > 0) {
    const accountsToInsert = backupData.accounts.map(({ id, account_id, user_id, linked_goal_id, ...account }) => ({
      ...account,
      user_id: user.id,
      account_id: accountId,
      // Goals are inserted later; clear stale FK refs from the backup (invalid cross-account IDs).
      linked_goal_id: null,
    }));

    const { data, error } = await supabase
      .from('accounts')
      .insert(accountsToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting accounts:', error);
      throw error;
    }

    // Build ID mapping (old ID -> new ID)
    backupData.accounts.forEach((oldAccount, index) => {
      accountIdMap.set(oldAccount.id, data[index].id);
    });
    console.log('[Import] Inserted', data.length, 'accounts');
  }

  // Insert categories (batch)
  if (backupData.categories && backupData.categories.length > 0) {
    const categoriesToInsert = backupData.categories.map(({ id, account_id, user_id, ...category }) => ({
      ...category,
      user_id: user.id,
      account_id: accountId,
    }));

    const { data, error } = await supabase
      .from('categories')
      .insert(categoriesToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting categories:', error);
      throw error;
    }

    backupData.categories.forEach((oldCategory, index) => {
      categoryIdMap.set(oldCategory.id, data[index].id);
    });
    console.log('[Import] Inserted', data.length, 'categories');
  }

  // Insert credit cards (batch)
  if (backupData.credit_cards && backupData.credit_cards.length > 0) {
    const creditCardsToInsert = backupData.credit_cards.map(({ id, account_id, user_id, ...creditCard }) => ({
      ...creditCard,
      user_id: user.id,
      account_id: accountId,
    }));

    const { data, error } = await supabase
      .from('credit_cards')
      .insert(creditCardsToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting credit cards:', error);
      throw error;
    }

    backupData.credit_cards.forEach((oldCreditCard, index) => {
      creditCardIdMap.set(oldCreditCard.id, data[index].id);
    });
    console.log('[Import] Inserted', data.length, 'credit cards');
  }

  // Insert non_cash_assets (batch) - before loans/income_streams so linked_non_cash_asset_id can be remapped
  if (backupData.non_cash_assets && backupData.non_cash_assets.length > 0) {
    try {
      const nonCashAssetsToInsert = backupData.non_cash_assets.map(({ id, account_id, ...asset }) => ({
        ...asset,
        account_id: accountId,
      }));

      const { data, error } = await supabase
        .from('non_cash_assets')
        .insert(nonCashAssetsToInsert)
        .select('id');

      if (error) throw error;

      backupData.non_cash_assets.forEach((oldAsset, index) => {
        if (data[index]) assetIdMap.set(oldAsset.id, data[index].id);
      });
      console.log('[Import] Inserted', data.length, 'non-cash assets');
    } catch (error: any) {
      if (error?.message?.includes('Could not find the table') || error?.message?.includes('does not exist') || error?.code === 'PGRST204') {
        console.warn('[Import] non_cash_assets table does not exist, skipping');
      } else {
        throw error;
      }
    }
  }

  // Insert loans (batch) - remap linked_non_cash_asset_id when non_cash_assets are in backup
  if (backupData.loans && backupData.loans.length > 0) {
    const loansToInsert = backupData.loans.map(({ id, account_id, user_id, linked_non_cash_asset_id, ...loan }) => ({
      ...loan,
      user_id: user.id,
      account_id: accountId,
      linked_non_cash_asset_id: linked_non_cash_asset_id != null && assetIdMap.has(linked_non_cash_asset_id) ? assetIdMap.get(linked_non_cash_asset_id)! : null,
    }));

    const { data, error } = await supabase
      .from('loans')
      .insert(loansToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting loans:', error);
      throw error;
    }

    backupData.loans.forEach((oldLoan, index) => {
      loanIdMap.set(oldLoan.id, data[index].id);
    });
    console.log('[Import] Inserted', data.length, 'loans');
  }

  // Insert goals (batch with remapped foreign keys)
  if (backupData.goals && backupData.goals.length > 0) {
    const goalsToInsert = backupData.goals.map(({ id, account_id, user_id, linked_account_id, linked_category_id, linked_credit_card_id, linked_loan_id, ...goal }) => ({
      ...goal,
      user_id: user.id,
      account_id: accountId,
      linked_account_id: linked_account_id ? (accountIdMap.get(linked_account_id) || null) : null,
      linked_category_id: linked_category_id ? (categoryIdMap.get(linked_category_id) || null) : null,
      linked_credit_card_id: linked_credit_card_id ? (creditCardIdMap.get(linked_credit_card_id) || null) : null,
      linked_loan_id: linked_loan_id ? (loanIdMap.get(linked_loan_id) || null) : null,
    }));

    const { data, error } = await supabase
      .from('goals')
      .insert(goalsToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting goals:', error);
      throw error;
    }

    backupData.goals.forEach((oldGoal, index) => {
      if (data[index]) {
        goalIdMap.set(oldGoal.id, data[index].id);
      }
    });
    console.log('[Import] Inserted', goalsToInsert.length, 'goals');

    // Restore account ↔ goal links after both are inserted
    for (const oldAccount of backupData.accounts ?? []) {
      if (!oldAccount.linked_goal_id || !goalIdMap.has(oldAccount.linked_goal_id)) {
        continue;
      }
      const newAccountId = accountIdMap.get(oldAccount.id);
      const newGoalId = goalIdMap.get(oldAccount.linked_goal_id);
      if (!newAccountId || !newGoalId) {
        continue;
      }
      const { error: linkError } = await supabase
        .from('accounts')
        .update({ linked_goal_id: newGoalId })
        .eq('id', newAccountId);
      if (linkError) {
        console.warn('[Import] Failed to restore account goal link:', linkError);
      }
    }
  }

  // Insert merchant groups (batch)
  if (backupData.merchant_groups && backupData.merchant_groups.length > 0) {
    const merchantGroupsToInsert = backupData.merchant_groups.map(
      ({ id, account_id, user_id, global_merchant_id, ...group }) => ({
        ...group,
        user_id: user.id,
        account_id: accountId,
        global_merchant_id:
          global_merchant_id != null && validGlobalMerchantIds.has(global_merchant_id)
            ? global_merchant_id
            : null,
      })
    );

    const clearedGlobalMerchantLinks = backupData.merchant_groups.filter(
      (group) => group.global_merchant_id != null && !validGlobalMerchantIds.has(group.global_merchant_id)
    ).length;
    if (clearedGlobalMerchantLinks > 0) {
      console.warn(
        `[Import] Cleared global_merchant_id on ${clearedGlobalMerchantLinks} merchant groups (referenced global merchants not found in this environment)`
      );
    }

    const { data, error } = await supabase
      .from('merchant_groups')
      .insert(merchantGroupsToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting merchant groups:', error);
      throw error;
    }

    backupData.merchant_groups.forEach((oldGroup, index) => {
      merchantGroupIdMap.set(oldGroup.id, data[index].id);
    });
    console.log('[Import] Inserted', data.length, 'merchant groups');
  }

  // Insert merchant mappings (batch with remapped merchant_group_id)
  if (backupData.merchant_mappings && backupData.merchant_mappings.length > 0) {
    const merchantMappingsToInsert = backupData.merchant_mappings.map(({ id, account_id, user_id, merchant_group_id, category_id, ...mapping }) => ({
      ...mapping,
      user_id: user.id,
      account_id: accountId,
      merchant_group_id: merchant_group_id ? (merchantGroupIdMap.get(merchant_group_id) || null) : null,
    }));

    const { error } = await supabase
      .from('merchant_mappings')
      .insert(merchantMappingsToInsert);

    if (error) {
      console.error('[Import] Error inserting merchant mappings:', error);
      throw error;
    }
    console.log('[Import] Inserted', merchantMappingsToInsert.length, 'merchant mappings');
  }

  // Insert merchant category rules (batch with remapped IDs)
  if (backupData.merchant_category_rules && backupData.merchant_category_rules.length > 0) {
    const merchantCategoryRulesToInsert = backupData.merchant_category_rules.map(({ id, account_id, user_id, merchant_group_id, category_id, ...rule }) => ({
      ...rule,
      user_id: user.id,
      account_id: accountId,
      merchant_group_id: merchant_group_id ? (merchantGroupIdMap.get(merchant_group_id) || null) : null,
      category_id: category_id ? (categoryIdMap.get(category_id) || null) : null,
    }));

    const { error } = await supabase
      .from('merchant_category_rules')
      .insert(merchantCategoryRulesToInsert);

    if (error) {
      console.error('[Import] Error inserting merchant category rules:', error);
      throw error;
    }
    console.log('[Import] Inserted', merchantCategoryRulesToInsert.length, 'merchant category rules');
  }

  // Insert tags (after merchant groups, before transactions)
  if (backupData.tags && backupData.tags.length > 0) {
    const tagsToInsert = backupData.tags.map(({ id, account_id, user_id, ...tag }) => ({
      ...tag,
      user_id: user.id,
      account_id: accountId,
    }));

    const { data, error } = await supabase
      .from('tags')
      .insert(tagsToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting tags:', error);
      throw error;
    }

    backupData.tags.forEach((oldTag, index) => {
      tagIdMap.set(oldTag.id, data[index].id);
    });
    console.log('[Import] Inserted', data.length, 'tags');
  }

  // Insert tag_rules (after tags are inserted, remap tag_id)
  if (backupData.tag_rules && backupData.tag_rules.length > 0) {
    const tagRulesToInsert = backupData.tag_rules
      .map(({ id, account_id, user_id, tag_id, ...rule }) => ({
        ...rule,
        user_id: user.id,
        account_id: accountId,
        tag_id: tag_id ? (tagIdMap.get(tag_id) || null) : null,
      }))
      .filter(rule => rule.tag_id); // Only include rules with valid tag mappings

    if (tagRulesToInsert.length > 0) {
      const { error } = await supabase
        .from('tag_rules')
        .insert(tagRulesToInsert);

      if (error) {
        console.error('[Import] Error inserting tag rules:', error);
        throw error;
      }
      console.log('[Import] Inserted', tagRulesToInsert.length, 'tag rules');
    }
  }

  // Insert transactions (batch with remapped foreign keys)
  if (backupData.transactions && backupData.transactions.length > 0) {
    const transactionsToInsert = backupData.transactions.map(
      ({
        id,
        budget_account_id,
        user_id,
        merchant_group_id,
        merchant_override_id,
        account_id,
        credit_card_id,
        ...transaction
      }) => ({
        ...transaction,
        user_id: user.id,
        budget_account_id: accountId,
        merchant_group_id: merchant_group_id ? (merchantGroupIdMap.get(merchant_group_id) || null) : null,
        merchant_override_id:
          merchant_override_id != null && validGlobalMerchantIds.has(merchant_override_id)
            ? merchant_override_id
            : null,
        account_id: account_id ? (accountIdMap.get(account_id) || null) : null,
        credit_card_id: credit_card_id ? (creditCardIdMap.get(credit_card_id) || null) : null,
      })
    );

    const clearedMerchantOverrides = backupData.transactions.filter(
      (transaction) =>
        transaction.merchant_override_id != null &&
        !validGlobalMerchantIds.has(transaction.merchant_override_id)
    ).length;
    if (clearedMerchantOverrides > 0) {
      console.warn(
        `[Import] Cleared merchant_override_id on ${clearedMerchantOverrides} transactions (referenced global merchants not found in this environment)`
      );
    }

    const { data, error } = await supabase
      .from('transactions')
      .insert(transactionsToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting transactions:', error);
      throw error;
    }

    if (backupData.transactions.length !== data.length) {
      console.error(`[Import] Mismatch: Expected ${backupData.transactions.length} transactions, got ${data.length} back from insert`);
    }
    backupData.transactions.forEach((oldTransaction, index) => {
      if (data[index]) {
        transactionIdMap.set(oldTransaction.id, data[index].id);
      } else {
        console.error(`[Import] Missing transaction data at index ${index} for transaction ID ${oldTransaction.id}`);
      }
    });
    console.log('[Import] Inserted', data.length, 'transactions');
    console.log('[Import] Transaction ID map size:', transactionIdMap.size, 'expected:', backupData.transactions.length);
  }

  // Insert transaction splits (batch with remapped IDs)
  if (backupData.transaction_splits && backupData.transaction_splits.length > 0) {
    const transactionSplitsToInsert = backupData.transaction_splits
      .map(({ transaction_id, category_id, transactions, ...split }) => {
        const newTransactionId = transaction_id ? (transactionIdMap.get(transaction_id) || null) : null;
        const newCategoryId = category_id ? (categoryIdMap.get(category_id) || null) : null;
        return {
          ...split,
          transaction_id: newTransactionId,
          category_id: newCategoryId,
        };
      })
      .filter(split => {
        // Only include splits that have both transaction_id and category_id mapped successfully
        if (!split.transaction_id || !split.category_id) {
          console.warn(`[Import] Skipping split with missing mapping: transaction_id=${split.transaction_id}, category_id=${split.category_id}`);
          return false;
        }
        return true;
      });

    if (transactionSplitsToInsert.length === 0) {
      console.warn('[Import] No valid transaction splits to insert after filtering');
    } else {
      // In chunks, so every new id comes back. Tags on a part need it.
      for (const chunk of chunkValues(transactionSplitsToInsert, 500)) {
        const { data, error } = await supabase
          .from('transaction_splits')
          .insert(chunk.map(({ id, ...split }) => split))
          .select('id');

        if (error) {
          console.error('[Import] Error inserting transaction splits:', error);
          throw error;
        }
        chunk.forEach((oldSplit, index) => transactionSplitIdMap.set(oldSplit.id, data[index].id));
      }
      console.log('[Import] Inserted', transactionSplitsToInsert.length, 'transaction splits (filtered from', backupData.transaction_splits.length, 'total)');
    }
  }

  // Insert imported transactions (batch)
  // Note: imported_transactions has UNIQUE(account_id, hash) constraint, so duplicates will fail
  if (backupData.imported_transactions && backupData.imported_transactions.length > 0) {
    const importedTransactionsToInsert = backupData.imported_transactions.map(({ id, account_id, user_id, ...importedTx }) => ({
      ...importedTx,
      user_id: user.id,
      account_id: accountId,
    }));

    let { data, error } = await supabase
      .from('imported_transactions')
      .insert(importedTransactionsToInsert)
      .select('id, hash');

    // Handle duplicate hash constraint violations
    if (error && error.code === '23505') {
      console.warn('[Import] Duplicate hashes detected in imported_transactions, filtering duplicates...');
      
      // Get existing hashes in this budget
      const hashes = backupData.imported_transactions.map(tx => tx.hash).filter(h => h);
      const { data: existingHashes } = await supabase
        .from('imported_transactions')
        .select('id, hash')
        .eq('account_id', accountId)
        .in('hash', hashes);

      const existingHashSet = new Set(existingHashes?.map(h => h.hash) || []);
      const existingHashToIdMap = new Map(existingHashes?.map(h => [h.hash, h.id]) || []);

      // Filter out duplicates and retry
      const nonDuplicates: any[] = [];
      const duplicateIndices: number[] = [];
      
      backupData.imported_transactions.forEach((oldTx, index) => {
        if (existingHashSet.has(oldTx.hash)) {
          // Use existing imported_transaction ID for the map
          const existingId = existingHashToIdMap.get(oldTx.hash);
          if (existingId) {
            importedTransactionIdMap.set(oldTx.id, existingId);
            duplicateIndices.push(index);
          }
        } else {
          nonDuplicates.push(importedTransactionsToInsert[index]);
        }
      });

      if (nonDuplicates.length > 0) {
        const { data: newData, error: retryError } = await supabase
          .from('imported_transactions')
          .insert(nonDuplicates)
          .select('id, hash');

        if (retryError) {
          console.error('[Import] Error inserting non-duplicate imported transactions:', retryError);
          throw retryError;
        }

        // Map the new inserted transactions
        let newIndex = 0;
        backupData.imported_transactions.forEach((oldTx, index) => {
          if (!duplicateIndices.includes(index)) {
            if (newData && newData[newIndex]) {
              importedTransactionIdMap.set(oldTx.id, newData[newIndex].id);
            }
            newIndex++;
          }
        });

        console.log('[Import] Inserted', newData?.length || 0, 'new imported transactions, reused', duplicateIndices.length, 'existing ones');
        data = newData || [];
      } else {
        console.log('[Import] All imported transactions were duplicates, reusing existing ones');
        data = [];
      }
    } else if (error) {
      console.error('[Import] Error inserting imported transactions:', error);
      throw error;
    } else {
      // Success - map all IDs
      if (!data) {
        console.error('[Import] No data returned from imported_transactions insert');
        throw new Error('Failed to insert imported transactions: no data returned');
      }
      
      const insertedData = data;
      if (backupData.imported_transactions.length !== insertedData.length) {
        console.error(`[Import] Mismatch: Expected ${backupData.imported_transactions.length} imported transactions, got ${insertedData.length} back from insert`);
      }
      backupData.imported_transactions.forEach((oldImportedTx, index) => {
        if (insertedData[index]) {
          importedTransactionIdMap.set(oldImportedTx.id, insertedData[index].id);
        } else {
          console.error(`[Import] Missing imported transaction data at index ${index} for imported transaction ID ${oldImportedTx.id}`);
        }
      });
      console.log('[Import] Inserted', insertedData.length, 'imported transactions');
    }
    
    console.log('[Import] Imported transaction ID map size:', importedTransactionIdMap.size, 'expected:', backupData.imported_transactions.length);
  }

  // Insert imported transaction links (batch with remapped IDs)
  // Note: imported_transaction_links doesn't have account_id - it links imported_transactions (which have account_id)
  // to transactions (which have budget_account_id). Both are remapped above, and we remap the IDs here.
  if (backupData.imported_transaction_links && backupData.imported_transaction_links.length > 0) {
    console.log('[Import] Processing', backupData.imported_transaction_links.length, 'imported transaction links');
    
    // Build sets of valid IDs from backup data for validation
    const validTransactionIds = new Set(backupData.transactions?.map(t => t.id) || []);
    const validImportedTransactionIds = new Set(backupData.imported_transactions?.map(t => t.id) || []);
    
    console.log('[Import] Valid transaction IDs in backup:', validTransactionIds.size);
    console.log('[Import] Valid imported transaction IDs in backup:', validImportedTransactionIds.size);
    console.log('[Import] Transaction ID map size:', transactionIdMap.size);
    console.log('[Import] Imported transaction ID map size:', importedTransactionIdMap.size);
    
    const importedTransactionLinksToInsert = backupData.imported_transaction_links
      .map((link: any) => {
        // Extract only the actual column values, excluding relation fields and id
        // The export query includes relations (transactions, imported_transactions) which we need to exclude
        const { id, imported_transaction_id, transaction_id, transactions, imported_transactions, ...rest } = link;
        
        // First check if the IDs exist in the backup data (data integrity check)
        if (transaction_id && !validTransactionIds.has(transaction_id)) {
          console.warn(`[Import] Orphaned link: transaction_id ${transaction_id} not found in backup transactions`);
        }
        if (imported_transaction_id && !validImportedTransactionIds.has(imported_transaction_id)) {
          console.warn(`[Import] Orphaned link: imported_transaction_id ${imported_transaction_id} not found in backup imported_transactions`);
        }
        
        // Remap IDs: imported_transaction_id was remapped when imported_transactions were inserted (line 704)
        // and transaction_id was remapped when transactions were inserted (line 644)
        const newImportedTransactionId = imported_transaction_id ? (importedTransactionIdMap.get(imported_transaction_id) || null) : null;
        const newTransactionId = transaction_id ? (transactionIdMap.get(transaction_id) || null) : null;
        
        // Debug logging for missing mappings
        if (imported_transaction_id && !newImportedTransactionId) {
          console.warn(`[Import] Missing imported_transaction_id mapping: old ID ${imported_transaction_id} not found in map (exists in backup: ${validImportedTransactionIds.has(imported_transaction_id)})`);
        }
        if (transaction_id && !newTransactionId) {
          console.warn(`[Import] Missing transaction_id mapping: old ID ${transaction_id} not found in map (exists in backup: ${validTransactionIds.has(transaction_id)})`);
        }
        
        // Only include actual table columns: imported_transaction_id, transaction_id, and created_at (if present)
        return {
          imported_transaction_id: newImportedTransactionId,
          transaction_id: newTransactionId,
          // Include created_at if it exists in the backup (it's optional with a default)
          ...(rest.created_at ? { created_at: rest.created_at } : {}),
        };
      })
      .filter(link => {
        // Only include links that have both imported_transaction_id and transaction_id mapped successfully
        if (!link.imported_transaction_id || !link.transaction_id) {
          console.warn(`[Import] Skipping imported transaction link with missing mapping: imported_transaction_id=${link.imported_transaction_id}, transaction_id=${link.transaction_id}`);
          return false;
        }
        return true;
      });

    if (importedTransactionLinksToInsert.length === 0) {
      console.warn('[Import] No valid imported transaction links to insert after filtering');
    } else {
      const { error } = await supabase
        .from('imported_transaction_links')
        .insert(importedTransactionLinksToInsert);

      if (error) {
        console.error('[Import] Error inserting imported transaction links:', error);
        throw error;
      }
      console.log('[Import] Inserted', importedTransactionLinksToInsert.length, 'imported transaction links (filtered from', backupData.imported_transaction_links.length, 'total)');
    }
  }

  // Insert transaction_tags (after transactions are inserted)
  if (backupData.transaction_tags && backupData.transaction_tags.length > 0) {
    const transactionTagsToInsert = backupData.transaction_tags
      // A tag on a part that couldn't be restored goes with it.
      .filter(({ split_id }) => split_id == null || transactionSplitIdMap.has(split_id))
      .map(({ id, transaction_id, tag_id, split_id, transactions, ...tt }) => ({
        ...tt,
        split_id: split_id == null ? null : transactionSplitIdMap.get(split_id),
        transaction_id: transaction_id ? (transactionIdMap.get(transaction_id) || null) : null,
        tag_id: tag_id ? (tagIdMap.get(tag_id) || null) : null,
      }))
      .filter(tt => tt.transaction_id && tt.tag_id); // Only include valid mappings

    if (transactionTagsToInsert.length > 0) {
      const { error } = await supabase
        .from('transaction_tags')
        .insert(transactionTagsToInsert);

      if (error) {
        console.error('[Import] Error inserting transaction tags:', error);
        throw error;
      }
      console.log('[Import] Inserted', transactionTagsToInsert.length, 'transaction tags');
    }
  }

  // Insert recurring_transactions (after transactions, categories, accounts, credit_cards, merchant_groups are inserted)
  if (backupData.recurring_transactions && backupData.recurring_transactions.length > 0) {
    const recurringTransactionsToInsert = backupData.recurring_transactions.map(({ 
      id, 
      budget_account_id, 
      user_id, 
      merchant_group_id, 
      category_id, 
      account_id, 
      credit_card_id, 
      ...recurringTx 
    }) => ({
      ...recurringTx,
      user_id: user.id,
      budget_account_id: accountId,
      merchant_group_id: merchant_group_id ? (merchantGroupIdMap.get(merchant_group_id) || null) : null,
      category_id: category_id ? (categoryIdMap.get(category_id) || null) : null,
      account_id: account_id ? (accountIdMap.get(account_id) || null) : null,
      credit_card_id: credit_card_id ? (creditCardIdMap.get(credit_card_id) || null) : null,
    }));

    const { data, error } = await supabase
      .from('recurring_transactions')
      .insert(recurringTransactionsToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting recurring transactions:', error);
      throw error;
    }

    if (backupData.recurring_transactions.length !== data.length) {
      console.error(`[Import] Mismatch: Expected ${backupData.recurring_transactions.length} recurring transactions, got ${data.length} back from insert`);
    }
    backupData.recurring_transactions.forEach((oldRecurringTx, index) => {
      if (data[index]) {
        recurringTransactionIdMap.set(oldRecurringTx.id, data[index].id);
      } else {
        console.warn(`[Import] Missing recurring transaction data at index ${index} for recurring transaction ID ${oldRecurringTx.id}`);
      }
    });
    console.log('[Import] Inserted', data.length, 'recurring transactions');
  }

  // Insert recurring_transaction_matches (after recurring_transactions and transactions are inserted)
  if (backupData.recurring_transaction_matches && backupData.recurring_transaction_matches.length > 0) {
    const recurringTransactionMatchesToInsert = backupData.recurring_transaction_matches
      .map(({ id, recurring_transaction_id, transaction_id, recurring_transactions, ...match }) => ({
        ...match,
        recurring_transaction_id: recurring_transaction_id ? (recurringTransactionIdMap.get(recurring_transaction_id) || null) : null,
        transaction_id: transaction_id ? (transactionIdMap.get(transaction_id) || null) : null,
      }))
      .filter(match => match.recurring_transaction_id && match.transaction_id); // Only include valid mappings

    if (recurringTransactionMatchesToInsert.length > 0) {
      const { error } = await supabase
        .from('recurring_transaction_matches')
        .insert(recurringTransactionMatchesToInsert);

      if (error) {
        console.error('[Import] Error inserting recurring transaction matches:', error);
        throw error;
      }
      console.log('[Import] Inserted', recurringTransactionMatchesToInsert.length, 'recurring transaction matches');
    }
  }

  if (backupData.recurring_charges?.length) await restoreCharges(createServiceRoleClient(), accountId, user.id, backupData.recurring_charges, transactionIdMap);

  // Insert notifications (after transactions are inserted, in case metadata references them)
  // Note: We only export account-scoped notifications (budget_account_id IS NOT NULL)
  // User-level notifications (budget_account_id IS NULL) are not included in account backups
  // All notifications in the backup should have budget_account_id set (from export filter)
  if (backupData.notifications && backupData.notifications.length > 0) {
    const notificationsToInsert = backupData.notifications
      .map(({ 
        id, 
        budget_account_id, 
        user_id, 
        ...notification 
      }) => ({
        ...notification,
        user_id: user.id, // Remap to current user (notifications are user-specific)
        budget_account_id: accountId, // Always set to target account (we only export account-scoped notifications)
        // Note: notification_type_id is a reference to notification_types table (lookup table)
        // We don't remap it as it's a reference table that should exist in the system
      }))
      .filter(notification => {
        // Ensure notification_type_id exists (should always be true, but safety check)
        // Also filter out any notifications that somehow have NULL budget_account_id (shouldn't happen, but safety)
        return notification.notification_type_id && accountId;
      });

    const { error } = await supabase
      .from('notifications')
      .insert(notificationsToInsert);

    if (error) {
      console.error('[Import] Error inserting notifications:', error);
      throw error;
    }
    console.log('[Import] Inserted', notificationsToInsert.length, 'notifications');
  }

  // Insert pending checks (batch)
  if (backupData.pending_checks && backupData.pending_checks.length > 0) {
    const pendingChecksToInsert = backupData.pending_checks.map(({ id, account_id, user_id, ...check }) => ({
      ...check,
      user_id: user.id,
      account_id: accountId,
    }));

    const { error } = await supabase
      .from('pending_checks')
      .insert(pendingChecksToInsert);

    if (error) {
      console.error('[Import] Error inserting pending checks:', error);
      throw error;
    }
    console.log('[Import] Inserted', pendingChecksToInsert.length, 'pending checks');
  }

  // Insert income settings (batch)
  // Note: income_settings table may not exist (data stored in settings table)
  if (backupData.income_settings && backupData.income_settings.length > 0) {
    try {
      const incomeSettingsToInsert = backupData.income_settings.map(({ id, account_id, user_id, ...income }) => ({
        ...income,
        user_id: user.id,
        account_id: accountId,
      }));

      const { error } = await supabase
        .from('income_settings')
        .insert(incomeSettingsToInsert);

      if (error) {
        // If table doesn't exist, skip (for backward compatibility)
        if (error.message?.includes('Could not find the table') || 
            error.message?.includes('does not exist') ||
            error.code === 'PGRST204') {
          console.warn('[Import] income_settings table does not exist, skipping (this is OK for older schemas)');
        } else {
          console.error('[Import] Error inserting income settings:', error);
          throw error;
        }
      } else {
        console.log('[Import] Inserted', incomeSettingsToInsert.length, 'income settings');
      }
    } catch (error: any) {
      if (error?.message?.includes('Could not find the table') || 
          error?.message?.includes('does not exist') ||
          error?.code === 'PGRST204') {
        console.warn('[Import] income_settings table does not exist, skipping (this is OK for older schemas)');
      } else {
        throw error;
      }
    }
  }

  // Insert income streams (batch) - remap linked_non_cash_asset_id when non_cash_assets are in backup
  const incomeStreams = backupData.income_streams || [];
  if (incomeStreams.length > 0) {
    try {
      const incomeStreamsToInsert = incomeStreams.map(({ id, account_id, linked_non_cash_asset_id, ...stream }: any) => ({
        ...stream,
        account_id: accountId,
        linked_non_cash_asset_id: linked_non_cash_asset_id != null && assetIdMap.has(linked_non_cash_asset_id) ? assetIdMap.get(linked_non_cash_asset_id)! : null,
      }));

      const { error } = await supabase
        .from('income_streams')
        .insert(incomeStreamsToInsert);

      if (error) {
        if (error.message?.includes('Could not find the table') || 
            error.message?.includes('does not exist') ||
            error.code === 'PGRST204') {
          console.warn('[Import] income_streams table does not exist, skipping (run migration 106)');
        } else {
          console.error('[Import] Error inserting income streams:', error);
          throw error;
        }
      } else {
        console.log('[Import] Inserted', incomeStreamsToInsert.length, 'income streams');
      }
    } catch (error: any) {
      if (error?.message?.includes('Could not find the table') || 
          error?.message?.includes('does not exist') ||
          error?.code === 'PGRST204') {
        console.warn('[Import] income_streams table does not exist, skipping');
      } else {
        throw error;
      }
    }
  }

  // Insert pre-tax deductions (batch)
  // Note: pre_tax_deductions table may not exist (data stored in settings table as JSON)
  if (backupData.pre_tax_deductions && backupData.pre_tax_deductions.length > 0) {
    try {
      const preTaxDeductionsToInsert = backupData.pre_tax_deductions.map(({ id, account_id, user_id, ...deduction }) => ({
        ...deduction,
        user_id: user.id,
        account_id: accountId,
      }));

      const { error } = await supabase
        .from('pre_tax_deductions')
        .insert(preTaxDeductionsToInsert);

      if (error) {
        // If table doesn't exist, skip (for backward compatibility)
        if (error.message?.includes('Could not find the table') || 
            error.message?.includes('does not exist') ||
            error.code === 'PGRST204') {
          console.warn('[Import] pre_tax_deductions table does not exist, skipping (this is OK - data stored in settings table)');
        } else {
          console.error('[Import] Error inserting pre-tax deductions:', error);
          throw error;
        }
      } else {
        console.log('[Import] Inserted', preTaxDeductionsToInsert.length, 'pre-tax deductions');
      }
    } catch (error: any) {
      if (error?.message?.includes('Could not find the table') || 
          error?.message?.includes('does not exist') ||
          error?.code === 'PGRST204') {
        console.warn('[Import] pre_tax_deductions table does not exist, skipping (this is OK - data stored in settings table)');
      } else {
        throw error;
      }
    }
  }

  // Insert settings (batch)
  if (backupData.settings && backupData.settings.length > 0) {
    const settingsToInsert = backupData.settings.map(({ id, account_id, user_id, ...setting }) => ({
      ...setting,
      user_id: user.id,
      account_id: accountId,
    }));

    const { error } = await supabase
      .from('settings')
      .insert(settingsToInsert);

    if (error) {
      console.error('[Import] Error inserting settings:', error);
      throw error;
    }
    console.log('[Import] Inserted', settingsToInsert.length, 'settings');
  }

  // Insert CSV import templates (batch) - remap target_account_id and target_credit_card_id
  if (backupData.csv_import_templates && backupData.csv_import_templates.length > 0) {
    const csvImportTemplatesToInsert = backupData.csv_import_templates.map(({ id, account_id, user_id, target_account_id, target_credit_card_id, ...template }) => ({
      ...template,
      user_id: user.id,
      account_id: accountId,
      target_account_id: target_account_id != null && accountIdMap.has(target_account_id) ? accountIdMap.get(target_account_id)! : null,
      target_credit_card_id: target_credit_card_id != null && creditCardIdMap.has(target_credit_card_id) ? creditCardIdMap.get(target_credit_card_id)! : null,
    }));

    const { data, error } = await supabase
      .from('csv_import_templates')
      .insert(csvImportTemplatesToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting CSV import templates:', error);
      throw error;
    }

    // Build ID mapping (old ID -> new ID) for foreign key remapping
    if (data) {
      backupData.csv_import_templates.forEach((oldTemplate, index) => {
        if (data[index]) {
          csvImportTemplateIdMap.set(oldTemplate.id, data[index].id);
        }
      });
    }
    console.log('[Import] Inserted', csvImportTemplatesToInsert.length, 'CSV import templates');
  }

  // Insert category monthly funding (batch with remapped category_id)
  if (backupData.category_monthly_funding && backupData.category_monthly_funding.length > 0) {
    const categoryMonthlyFundingToInsert = backupData.category_monthly_funding.map(({ id, account_id, user_id, category_id, ...funding }) => ({
      ...funding,
      user_id: user.id,
      account_id: accountId,
      category_id: category_id ? (categoryIdMap.get(category_id) || null) : null,
    }));

    const { error } = await supabase
      .from('category_monthly_funding')
      .insert(categoryMonthlyFundingToInsert);

    if (error) {
      console.error('[Import] Error inserting category monthly funding:', error);
      throw error;
    }
    console.log('[Import] Inserted', categoryMonthlyFundingToInsert.length, 'category monthly funding records');
  }

  // Insert user feature flags (batch)
  if (backupData.user_feature_flags && backupData.user_feature_flags.length > 0) {
    const userFeatureFlagsToInsert = backupData.user_feature_flags.map(({ id, user_id, ...flag }) => ({
      ...flag,
      account_id: accountId,
    }));

    const { error } = await supabase
      .from('user_feature_flags')
      .insert(userFeatureFlagsToInsert);

    if (error) {
      console.error('[Import] Error inserting user feature flags:', error);
      throw error;
    }
    console.log('[Import] Inserted', userFeatureFlagsToInsert.length, 'user feature flags');
  }

  // Insert AI conversations (batch)
  if (backupData.ai_conversations && backupData.ai_conversations.length > 0) {
    const aiConversationsToInsert = backupData.ai_conversations.map(({ id, account_id, user_id, ...conversation }) => ({
      ...conversation,
      user_id: user.id,
      account_id: accountId,
    }));

    const { error } = await supabase
      .from('ai_conversations')
      .insert(aiConversationsToInsert);

    if (error) {
      console.error('[Import] Error inserting AI conversations:', error);
      throw error;
    }
    console.log('[Import] Inserted', aiConversationsToInsert.length, 'AI conversations');
  }

  // Insert duplicate group reviews (batch with remapped transaction_ids)
  if (backupData.duplicate_group_reviews && backupData.duplicate_group_reviews.length > 0) {
    const duplicateGroupReviewsToInsert = backupData.duplicate_group_reviews.map(({ id, budget_account_id, transaction_ids, reviewed_by, ...review }) => {
      // Remap transaction_ids array to new transaction IDs
      const remappedTransactionIds = transaction_ids
        ? transaction_ids
            .map((oldId: number) => transactionIdMap.get(oldId))
            .filter((newId: number | undefined) => newId !== undefined) as number[]
        : [];

      // Sort transaction IDs for consistent comparison (required by unique constraint)
      const sortedTransactionIds = [...remappedTransactionIds].sort((a, b) => a - b);

      return {
        ...review,
        budget_account_id: accountId,
        transaction_ids: sortedTransactionIds,
        // Remap reviewed_by to current user (since we're importing to a different account, the original reviewer may not exist)
        reviewed_by: user.id, // Set to current importing user
      };
    }).filter(review => review.transaction_ids.length > 0); // Only include reviews with valid remapped transaction IDs

    if (duplicateGroupReviewsToInsert.length > 0) {
      // Check for existing duplicate_group_reviews to avoid constraint violations
      // The unique constraint is on (budget_account_id, transaction_ids)
      const transactionIdArrays = duplicateGroupReviewsToInsert.map(r => r.transaction_ids);
      const { data: existingReviews } = await supabase
        .from('duplicate_group_reviews')
        .select('transaction_ids')
        .eq('budget_account_id', accountId);

      const existingTransactionIdSets = new Set(
        (existingReviews || []).map((r: any) => JSON.stringify(r.transaction_ids.sort((a: number, b: number) => a - b)))
      );

      // Filter out reviews that already exist
      const newReviewsToInsert = duplicateGroupReviewsToInsert.filter(review => {
        const sortedIds = JSON.stringify(review.transaction_ids);
        return !existingTransactionIdSets.has(sortedIds);
      });

      // Also deduplicate within the backup data itself (in case multiple reviews map to same transaction_ids)
      const seenInBackup = new Set<string>();
      const deduplicatedReviews = newReviewsToInsert.filter(review => {
        const sortedIds = JSON.stringify(review.transaction_ids);
        if (seenInBackup.has(sortedIds)) {
          return false; // Duplicate within backup
        }
        seenInBackup.add(sortedIds);
        return true;
      });

      if (deduplicatedReviews.length > 0) {
        const { error } = await supabase
          .from('duplicate_group_reviews')
          .insert(deduplicatedReviews);

        if (error) {
          // If we still get a constraint violation, try upsert instead
          if (error.code === '23505') {
            console.warn('[Import] Duplicate constraint violation on duplicate_group_reviews, using upsert...');
            const upsertPromises = deduplicatedReviews.map(review =>
              supabase
                .from('duplicate_group_reviews')
                .upsert(review, {
                  onConflict: 'budget_account_id,transaction_ids',
                })
            );
            const results = await Promise.all(upsertPromises);
            const upsertErrors = results.filter(r => r.error).map(r => r.error);
            if (upsertErrors.length > 0) {
              console.error('[Import] Error upserting duplicate group reviews:', upsertErrors);
              throw upsertErrors[0];
            }
            console.log('[Import] Upserted', deduplicatedReviews.length, 'duplicate group reviews');
          } else {
            console.error('[Import] Error inserting duplicate group reviews:', error);
            throw error;
          }
        } else {
          console.log('[Import] Inserted', deduplicatedReviews.length, 'duplicate group reviews', 
            duplicateGroupReviewsToInsert.length !== deduplicatedReviews.length 
              ? `(filtered ${duplicateGroupReviewsToInsert.length - deduplicatedReviews.length} duplicates)`
              : '');
        }
      } else {
        console.log('[Import] All duplicate group reviews were duplicates, skipping insert');
      }
    }
  }

  // Insert automatic_import_setups (after accounts, credit_cards, csv_import_templates are inserted)
  const importSetupIdMap = new Map<number, number>();
  const savedSetups = (backupData.automatic_import_setups ?? []).map(setup => restoreImportSource(setup));
  const archivedSetupIds = new Set(savedSetups.filter(setup => setup.source_type === 'archived').map(setup => setup.id));
  if (savedSetups.length > 0) {
    const setupsToInsert = savedSetups.map(({
      id, 
      account_id, 
      user_id, 
      target_account_id, 
      target_credit_card_id,
      csv_mapping_template_id,
      created_by,
      ...setup 
    }) => ({
      ...setup,
      user_id: user.id,
      account_id: accountId,
      target_account_id: target_account_id ? (accountIdMap.get(target_account_id) || null) : null,
      target_credit_card_id: target_credit_card_id ? (creditCardIdMap.get(target_credit_card_id) || null) : null,
      csv_mapping_template_id: csv_mapping_template_id ? (csvImportTemplateIdMap.get(csv_mapping_template_id) || null) : null,
      // Remap created_by to current user (since we're importing to a different account, the original creator may not exist)
      created_by: user.id,
    }));

    const { data, error } = await supabase
      .from('automatic_import_setups')
      .insert(setupsToInsert)
      .select('id');

    if (error) {
      console.error('[Import] Error inserting automatic_import_setups:', error);
      throw error;
    }

    // Create ID mapping for queued_imports foreign key
    savedSetups.forEach((oldSetup, index) => {
      importSetupIdMap.set(oldSetup.id, data[index].id);
    });
    console.log('[Import] Inserted', data.length, 'automatic import setups');
  }

  // Insert queued_imports (after automatic_import_setups, categories, accounts, credit_cards, transactions are inserted)
  // Note: queued_imports requires import_setup_id (NOT NULL), so we can only restore if automatic_import_setups exist
  if (backupData.queued_imports && backupData.queued_imports.length > 0) {
    // Tags and transactions left out of this restore are still here, with the IDs they had.
    const kept = (type: BackupDataType) => Boolean(selection && !selection.includes(type));
    if (kept('tags')) {
      const { data, error } = await supabase.from('tags').select('id').eq('account_id', accountId);
      if (error) throw error;
      data.forEach(({ id }) => tagIdMap.set(id, id));
    }

    // Filter out queued_imports that don't have a valid import_setup_id mapping
    // This handles cases where:
    // 1. Older backups don't have automatic_import_setups
    // 2. The import_setup_id in the backup doesn't exist in automatic_import_setups
    const queuedImportsToInsert = backupData.queued_imports
      .map(({ 
        id, 
        account_id, 
        import_setup_id,
        suggested_category_id,
        target_account_id,
        target_credit_card_id,
        imported_transaction_id,
        csv_mapping_template_id,
        reviewed_by,
        tag_ids,
        duplicate_review_exclusions,
        category_review,
        category_suggestion,
        ...queuedImport 
      }) => {
        // Map import_setup_id - if it doesn't exist in the map, return null to filter out
        const mappedImportSetupId = import_setup_id ? (importSetupIdMap.get(import_setup_id) || null) : null;
        
        // Skip if import_setup_id cannot be mapped (required NOT NULL constraint)
        if (!mappedImportSetupId) {
          return null;
        }

        // The review shows the latest suggestion over the first one, so that's the one to keep.
        const suggestedCategoryId = category_suggestion ? category_suggestion.categoryId : suggested_category_id;

        return {
          ...queuedImport,
          csv_file_name: archivedSetupIds.has(import_setup_id) ? archivedImportFileName(queuedImport.csv_file_name) : queuedImport.csv_file_name,
          account_id: accountId,
          import_setup_id: mappedImportSetupId,
          suggested_category_id: suggestedCategoryId ? (categoryIdMap.get(suggestedCategoryId) || null) : null,
          category_review: restoreCategoryReview(category_review, { categories: categoryIdMap, accounts: accountIdMap, creditCards: creditCardIdMap, tags: tagIdMap }, user.id),
          tag_ids: restoredIds(tag_ids, tagIdMap),
          duplicate_review_exclusions: kept('transactions') ? duplicate_review_exclusions ?? [] : restoredIds(duplicate_review_exclusions, transactionIdMap),
          target_account_id: target_account_id ? (accountIdMap.get(target_account_id) || null) : null,
          target_credit_card_id: target_credit_card_id ? (creditCardIdMap.get(target_credit_card_id) || null) : null,
          imported_transaction_id: imported_transaction_id ? (transactionIdMap.get(imported_transaction_id) || null) : null,
          csv_mapping_template_id: csv_mapping_template_id ? (csvImportTemplateIdMap.get(csv_mapping_template_id) || null) : null,
          // Remap reviewed_by to current user (since we're importing to a different account, the original reviewer may not exist)
          reviewed_by: user.id, // Set to current importing user
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    if (queuedImportsToInsert.length > 0) {
      // The database only takes a review from its own command or from the server. The server can
      // save these because each one was rebuilt above from this budget's own records.
      const { error } = await createServiceRoleClient()
        .from('queued_imports')
        .insert(queuedImportsToInsert);

      if (error) {
        console.error('[Import] Error inserting queued_imports:', error);
        throw error;
      }
      console.log('[Import] Inserted', queuedImportsToInsert.length, 'queued imports');
      
      // Log if any were skipped
      const skipped = backupData.queued_imports.length - queuedImportsToInsert.length;
      if (skipped > 0) {
        console.warn(`[Import] Skipped ${skipped} queued imports due to missing import_setup_id mapping (likely from older backup)`);
      }
    } else if (backupData.queued_imports.length > 0) {
      console.warn('[Import] All queued imports were skipped - no valid import_setup_id mappings found (likely from older backup without automatic_import_setups)');
    }
  }

  // Insert category_balance_audit (after categories, transactions are inserted)
  if (backupData.category_balance_audit && backupData.category_balance_audit.length > 0) {
    const categoryBalanceAuditToInsert = backupData.category_balance_audit.map(({ 
      id, 
      category_id, 
      account_id, 
      user_id, 
      transaction_id,
      ...audit 
    }) => ({
      ...audit,
      made_by: audit.made_by ?? null, // Not in older backups, and we shouldn't guess
      category_id: category_id ? (categoryIdMap.get(category_id) || null) : null,
      account_id: accountId,
      user_id: user.id, // Remap to current importing user
      transaction_id: transaction_id ? (transactionIdMap.get(transaction_id) || null) : null,
    }))
    .filter((audit) => {
      // Filter out audit records that don't have a valid category_id mapping
      // This handles cases where categories might not exist in the backup
      return audit.category_id !== null;
    });

    if (categoryBalanceAuditToInsert.length > 0) {
      const { error } = await supabase
        .from('category_balance_audit')
        .insert(categoryBalanceAuditToInsert);

      if (error) {
        console.error('[Import] Error inserting category_balance_audit:', error);
        throw error;
      }
      console.log('[Import] Inserted', categoryBalanceAuditToInsert.length, 'category balance audit records');
      
      // Log if any were skipped
      const skipped = backupData.category_balance_audit.length - categoryBalanceAuditToInsert.length;
      if (skipped > 0) {
        console.warn(`[Import] Skipped ${skipped} category balance audit records due to missing category_id mapping`);
      }
    } else if (backupData.category_balance_audit.length > 0) {
      console.warn('[Import] All category balance audit records were skipped - no valid category_id mappings found');
    }
  }

  // Insert account_balance_audit (after accounts, transactions are inserted)
  if (backupData.account_balance_audit && backupData.account_balance_audit.length > 0) {
    const accountBalanceAuditToInsert = backupData.account_balance_audit.map(({ 
      id, 
      account_id, 
      budget_account_id, 
      user_id, 
      transaction_id,
      ...audit 
    }) => ({
      ...audit,
      made_by: audit.made_by ?? null, // Not in older backups, and we shouldn't guess
      account_id: account_id ? (accountIdMap.get(account_id) || null) : null,
      budget_account_id: accountId,
      user_id: user.id, // Remap to current importing user
      transaction_id: transaction_id ? (transactionIdMap.get(transaction_id) || null) : null,
    }))
    .filter((audit) => {
      // Filter out audit records that don't have a valid account_id mapping
      return audit.account_id !== null;
    });

    if (accountBalanceAuditToInsert.length > 0) {
      const { error } = await supabase
        .from('account_balance_audit')
        .insert(accountBalanceAuditToInsert);

      if (error) {
        console.error('[Import] Error inserting account_balance_audit:', error);
        throw error;
      }
      console.log('[Import] Inserted', accountBalanceAuditToInsert.length, 'account balance audit records');
      
      const skipped = backupData.account_balance_audit.length - accountBalanceAuditToInsert.length;
      if (skipped > 0) {
        console.warn(`[Import] Skipped ${skipped} account balance audit records due to missing account_id mapping`);
      }
    } else if (backupData.account_balance_audit.length > 0) {
      console.warn('[Import] All account balance audit records were skipped - no valid account_id mappings found');
    }
  }

  // Insert credit_card_balance_audit (after credit_cards, transactions are inserted)
  if (backupData.credit_card_balance_audit && backupData.credit_card_balance_audit.length > 0) {
    const creditCardBalanceAuditToInsert = backupData.credit_card_balance_audit.map(({ 
      id, 
      credit_card_id, 
      budget_account_id, 
      user_id, 
      transaction_id,
      ...audit 
    }) => ({
      ...audit,
      made_by: audit.made_by ?? null, // Not in older backups, and we shouldn't guess
      credit_card_id: credit_card_id ? (creditCardIdMap.get(credit_card_id) || null) : null,
      budget_account_id: accountId,
      user_id: user.id, // Remap to current importing user
      transaction_id: transaction_id ? (transactionIdMap.get(transaction_id) || null) : null,
    }))
    .filter((audit) => {
      // Filter out audit records that don't have a valid credit_card_id mapping
      return audit.credit_card_id !== null;
    });

    if (creditCardBalanceAuditToInsert.length > 0) {
      const { error } = await supabase
        .from('credit_card_balance_audit')
        .insert(creditCardBalanceAuditToInsert);

      if (error) {
        console.error('[Import] Error inserting credit_card_balance_audit:', error);
        throw error;
      }
      console.log('[Import] Inserted', creditCardBalanceAuditToInsert.length, 'credit card balance audit records');
      
      const skipped = backupData.credit_card_balance_audit.length - creditCardBalanceAuditToInsert.length;
      if (skipped > 0) {
        console.warn(`[Import] Skipped ${skipped} credit card balance audit records due to missing credit_card_id mapping`);
      }
    } else if (backupData.credit_card_balance_audit.length > 0) {
      console.warn('[Import] All credit card balance audit records were skipped - no valid credit_card_id mappings found');
    }
  }

  // Insert loan_balance_audit (after loans, transactions are inserted)
  if (backupData.loan_balance_audit && backupData.loan_balance_audit.length > 0) {
    const loanBalanceAuditToInsert = backupData.loan_balance_audit.map(({ 
      id, 
      loan_id, 
      budget_account_id, 
      user_id, 
      transaction_id,
      ...audit 
    }) => ({
      ...audit,
      made_by: audit.made_by ?? null, // Not in older backups, and we shouldn't guess
      loan_id: loan_id ? (loanIdMap.get(loan_id) || null) : null,
      budget_account_id: accountId,
      user_id: user.id, // Remap to current importing user
      transaction_id: transaction_id ? (transactionIdMap.get(transaction_id) || null) : null,
    }))
    .filter((audit) => {
      // Filter out audit records that don't have a valid loan_id mapping
      return audit.loan_id !== null;
    });

    if (loanBalanceAuditToInsert.length > 0) {
      const { error } = await supabase
        .from('loan_balance_audit')
        .insert(loanBalanceAuditToInsert);

      if (error) {
        console.error('[Import] Error inserting loan_balance_audit:', error);
        throw error;
      }
      console.log('[Import] Inserted', loanBalanceAuditToInsert.length, 'loan balance audit records');
      
      const skipped = backupData.loan_balance_audit.length - loanBalanceAuditToInsert.length;
      if (skipped > 0) {
        console.warn(`[Import] Skipped ${skipped} loan balance audit records due to missing loan_id mapping`);
      }
    } else if (backupData.loan_balance_audit.length > 0) {
      console.warn('[Import] All loan balance audit records were skipped - no valid loan_id mappings found');
    }
  }

  // Insert asset_value_audit (after non_cash_assets are inserted; remap asset_id via assetIdMap)
  if (backupData.asset_value_audit && backupData.asset_value_audit.length > 0 && assetIdMap.size > 0) {
    try {
      const assetValueAuditToInsert = backupData.asset_value_audit
        .map(({ id, asset_id, budget_account_id, user_id, ...audit }: any) => ({
          ...audit,
          made_by: audit.made_by ?? null, // Not in older backups, and we shouldn't guess
          asset_id: asset_id != null ? (assetIdMap.get(asset_id) ?? null) : null,
          budget_account_id: accountId,
          user_id: user.id,
        }))
        .filter((audit: any) => audit.asset_id != null);

      if (assetValueAuditToInsert.length > 0) {
        const { error } = await supabase
          .from('asset_value_audit')
          .insert(assetValueAuditToInsert);

        if (error) {
          if (error.message?.includes('Could not find the table') || error.message?.includes('does not exist') || error.code === 'PGRST204') {
            console.warn('[Import] asset_value_audit table does not exist, skipping');
          } else {
            throw error;
          }
        } else {
          console.log('[Import] Inserted', assetValueAuditToInsert.length, 'asset value audit records');
        }
      }
      if (backupData.asset_value_audit.length > assetValueAuditToInsert.length) {
        console.warn('[Import] Skipped', backupData.asset_value_audit.length - assetValueAuditToInsert.length, 'asset_value_audit records (no matching asset in backup)');
      }
    } catch (error: any) {
      if (error?.message?.includes('Could not find the table') || error?.message?.includes('does not exist') || error?.code === 'PGRST204') {
        console.warn('[Import] asset_value_audit table does not exist, skipping');
      } else {
        throw error;
      }
    }
  } else if (backupData.asset_value_audit?.length && assetIdMap.size === 0) {
    console.warn('[Import] Skipping asset_value_audit records - backup has no non_cash_assets (backwards compatibility)');
  }

  // Insert net_worth_snapshots (no foreign key dependencies except budget_account_id)
  // Note: net_worth_snapshots has UNIQUE(budget_account_id, snapshot_date) constraint, so duplicates will fail
  if (backupData.net_worth_snapshots && backupData.net_worth_snapshots.length > 0) {
    const netWorthSnapshotsToInsert = backupData.net_worth_snapshots.map(({ 
      id, 
      budget_account_id, 
      ...snapshot 
    }) => ({
      ...snapshot,
      budget_account_id: accountId,
    }));

    let { error } = await supabase
      .from('net_worth_snapshots')
      .insert(netWorthSnapshotsToInsert);

    // Handle duplicate (budget_account_id, snapshot_date) constraint violations
    if (error && error.code === '23505') {
      console.warn('[Import] Duplicate snapshots detected in net_worth_snapshots, filtering duplicates...');
      
      // Get existing snapshots for this account
      const snapshotDates = backupData.net_worth_snapshots.map(s => s.snapshot_date).filter(d => d);
      const { data: existingSnapshots } = await supabase
        .from('net_worth_snapshots')
        .select('budget_account_id, snapshot_date')
        .eq('budget_account_id', accountId)
        .in('snapshot_date', snapshotDates);

      const existingSnapshotSet = new Set(
        existingSnapshots?.map(s => `${s.budget_account_id}-${s.snapshot_date}`) || []
      );

      // Filter out duplicates and retry
      const nonDuplicates = netWorthSnapshotsToInsert.filter((snapshot) => {
        const key = `${snapshot.budget_account_id}-${snapshot.snapshot_date}`;
        return !existingSnapshotSet.has(key);
      });

      if (nonDuplicates.length > 0) {
        const { error: retryError } = await supabase
          .from('net_worth_snapshots')
          .insert(nonDuplicates);

        if (retryError) {
          console.error('[Import] Error inserting non-duplicate net worth snapshots:', retryError);
          throw retryError;
        }
        console.log('[Import] Inserted', nonDuplicates.length, 'net worth snapshots (skipped', netWorthSnapshotsToInsert.length - nonDuplicates.length, 'duplicates)');
      } else {
        console.log('[Import] All net worth snapshots were duplicates, skipped insertion');
      }
    } else if (error) {
      console.error('[Import] Error inserting net_worth_snapshots:', error);
      throw error;
    } else {
      console.log('[Import] Inserted', netWorthSnapshotsToInsert.length, 'net worth snapshots');
    }
  }

  if (recovery) await restorePlaid(accountId,recovery,accountIdMap,creditCardIdMap);
  console.log('[Import] Import completed successfully');
}
