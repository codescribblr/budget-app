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
import { backUpCharges, type ChargeBackup } from './recurring-charges/store';
import { exportPlaid } from './plaid/backup';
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
      // Without an order, a row could be on two pages or on none.
      const { data, error } = await queryBuilder(batchSize, offset).order('id');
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
    // Chats and notifications are personal, and an API key can read every member's, so ask only for this person's
    fetchAllRecords((limit, offset) => supabase.from('ai_conversations').select('*').eq('account_id', accountId).eq('user_id', user.id).range(offset, offset + limit - 1)),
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
