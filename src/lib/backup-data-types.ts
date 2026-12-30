/** Keys in backup JSON that hold exportable data arrays (excluding metadata). */
export const BACKUP_DATA_TYPES = [
  'accounts',
  'categories',
  'credit_cards',
  'loans',
  'non_cash_assets',
  'transactions',
  'transaction_splits',
  'imported_transactions',
  'imported_transaction_links',
  'merchant_groups',
  'merchant_mappings',
  'merchant_category_rules',
  'pending_checks',
  'income_settings',
  'income_streams',
  'pre_tax_deductions',
  'settings',
  'goals',
  'csv_import_templates',
  'category_monthly_funding',
  'user_feature_flags',
  'ai_conversations',
  'duplicate_group_reviews',
  'plaid_connections',
  'automatic_import_setups',
  'queued_imports',
  'tags',
  'transaction_tags',
  'tag_rules',
  'recurring_transactions',
  'recurring_transaction_matches',
  'recurring_charges',
  'notifications',
  'category_balance_audit',
  'account_balance_audit',
  'credit_card_balance_audit',
  'loan_balance_audit',
  'asset_value_audit',
  'net_worth_snapshots',
] as const;

export type BackupDataType = (typeof BACKUP_DATA_TYPES)[number];

export interface BackupDataTypeInfo {
  key: BackupDataType;
  label: string;
  description: string;
  group: string;
}

export const BACKUP_DATA_TYPE_INFO: Record<BackupDataType, BackupDataTypeInfo> = {
  accounts: {
    key: 'accounts',
    label: 'Bank Accounts',
    description: 'Checking, savings, and cash accounts',
    group: 'Core',
  },
  categories: {
    key: 'categories',
    label: 'Budget Categories',
    description: 'Category envelopes and balances',
    group: 'Core',
  },
  credit_cards: {
    key: 'credit_cards',
    label: 'Credit Cards',
    description: 'Credit card accounts and limits',
    group: 'Core',
  },
  loans: {
    key: 'loans',
    label: 'Loans',
    description: 'Loan accounts and balances',
    group: 'Core',
  },
  non_cash_assets: {
    key: 'non_cash_assets',
    label: 'Non-Cash Assets',
    description: 'Investments, property, and other assets',
    group: 'Core',
  },
  transactions: {
    key: 'transactions',
    label: 'Transactions',
    description: 'Income, expenses, and transfers',
    group: 'Transactions',
  },
  transaction_splits: {
    key: 'transaction_splits',
    label: 'Transaction Splits',
    description: 'How transactions are split across categories',
    group: 'Transactions',
  },
  imported_transactions: {
    key: 'imported_transactions',
    label: 'Import History',
    description: 'Previously imported transactions (duplicate prevention)',
    group: 'Transactions',
  },
  imported_transaction_links: {
    key: 'imported_transaction_links',
    label: 'Import Links',
    description: 'Links between imports and transactions',
    group: 'Transactions',
  },
  pending_checks: {
    key: 'pending_checks',
    label: 'Pending Checks',
    description: 'Outstanding checks not yet cleared',
    group: 'Transactions',
  },
  merchant_groups: {
    key: 'merchant_groups',
    label: 'Merchant Groups',
    description: 'Normalized merchant names',
    group: 'Merchants',
  },
  merchant_mappings: {
    key: 'merchant_mappings',
    label: 'Merchant Mappings',
    description: 'Patterns mapped to merchant groups',
    group: 'Merchants',
  },
  merchant_category_rules: {
    key: 'merchant_category_rules',
    label: 'Merchant Category Rules',
    description: 'Auto-categorization rules from merchant patterns',
    group: 'Merchants',
  },
  tags: {
    key: 'tags',
    label: 'Tags',
    description: 'Transaction tags',
    group: 'Tags',
  },
  transaction_tags: {
    key: 'transaction_tags',
    label: 'Transaction Tags',
    description: 'Tag assignments on transactions',
    group: 'Tags',
  },
  tag_rules: {
    key: 'tag_rules',
    label: 'Tag Rules',
    description: 'Automatic tag assignment rules',
    group: 'Tags',
  },
  recurring_transactions: {
    key: 'recurring_transactions',
    label: 'Recurring Transactions',
    description: 'Detected and configured recurring patterns',
    group: 'Recurring',
  },
  recurring_transaction_matches: {
    key: 'recurring_transaction_matches',
    label: 'Recurring Matches',
    description: 'Links between recurring patterns and transactions',
    group: 'Recurring',
  },
  recurring_charges: {
    key: 'recurring_charges',
    label: 'Subscriptions & Bills',
    description: 'What was found in your transactions, what you hid, and your alert choices',
    group: 'Recurring',
  },
  income_settings: {
    key: 'income_settings',
    label: 'Income Settings',
    description: 'Salary and pay configuration',
    group: 'Budget & Settings',
  },
  income_streams: {
    key: 'income_streams',
    label: 'Income Streams',
    description: 'Multiple income sources',
    group: 'Budget & Settings',
  },
  pre_tax_deductions: {
    key: 'pre_tax_deductions',
    label: 'Pre-Tax Deductions',
    description: 'Pre-tax deduction line items',
    group: 'Budget & Settings',
  },
  settings: {
    key: 'settings',
    label: 'Settings',
    description: 'Budget preferences and configuration',
    group: 'Budget & Settings',
  },
  goals: {
    key: 'goals',
    label: 'Goals',
    description: 'Savings and debt payoff goals',
    group: 'Budget & Settings',
  },
  category_monthly_funding: {
    key: 'category_monthly_funding',
    label: 'Category Monthly Funding',
    description: 'Monthly funding targets per category',
    group: 'Budget & Settings',
  },
  csv_import_templates: {
    key: 'csv_import_templates',
    label: 'CSV Import Templates',
    description: 'Saved CSV column mapping templates',
    group: 'Import Automation',
  },
  plaid_connections: { key: 'plaid_connections', label: 'Plaid connections', description: 'Encrypted bank connections, account mappings and sync progress', group: 'Import Automation' },
  automatic_import_setups: {
    key: 'automatic_import_setups',
    label: 'Automatic Import Setups',
    description: 'Email and other automatic import settings',
    group: 'Import Automation',
  },
  queued_imports: {
    key: 'queued_imports',
    label: 'Queued Imports',
    description: 'Transactions waiting for review before import',
    group: 'Import Automation',
  },
  duplicate_group_reviews: {
    key: 'duplicate_group_reviews',
    label: 'Duplicate Reviews',
    description: 'Reviewed duplicate transaction groups',
    group: 'Import Automation',
  },
  user_feature_flags: {
    key: 'user_feature_flags',
    label: 'Feature Flags',
    description: 'Enabled beta and experimental features',
    group: 'Other',
  },
  ai_conversations: {
    key: 'ai_conversations',
    label: 'AI Conversations',
    description: 'Budget assistant chat history',
    group: 'Other',
  },
  notifications: {
    key: 'notifications',
    label: 'Notifications',
    description: 'Notification history for this budget',
    group: 'Other',
  },
  net_worth_snapshots: {
    key: 'net_worth_snapshots',
    label: 'Net Worth Snapshots',
    description: 'Historical net worth records',
    group: 'Other',
  },
  category_balance_audit: {
    key: 'category_balance_audit',
    label: 'Category Balance Audit',
    description: 'Category balance change history',
    group: 'Audit History',
  },
  account_balance_audit: {
    key: 'account_balance_audit',
    label: 'Account Balance Audit',
    description: 'Bank account balance change history',
    group: 'Audit History',
  },
  credit_card_balance_audit: {
    key: 'credit_card_balance_audit',
    label: 'Credit Card Balance Audit',
    description: 'Credit card balance change history',
    group: 'Audit History',
  },
  loan_balance_audit: {
    key: 'loan_balance_audit',
    label: 'Loan Balance Audit',
    description: 'Loan balance change history',
    group: 'Audit History',
  },
  asset_value_audit: {
    key: 'asset_value_audit',
    label: 'Asset Value Audit',
    description: 'Non-cash asset value change history',
    group: 'Audit History',
  },
};

/**
 * Types that must also be included when exporting/importing a given type.
 * Transitive closure is applied by resolveBackupTypeSelection().
 */
export const BACKUP_TYPE_DEPENDENCIES: Record<BackupDataType, BackupDataType[]> = {
  accounts: [],
  categories: [],
  credit_cards: [],
  loans: ['non_cash_assets'],
  non_cash_assets: [],
  transactions: ['accounts', 'credit_cards', 'merchant_groups'],
  transaction_splits: ['transactions', 'categories'],
  imported_transactions: [],
  imported_transaction_links: ['imported_transactions', 'transactions'],
  merchant_groups: [],
  merchant_mappings: ['merchant_groups'],
  merchant_category_rules: ['merchant_groups', 'categories'],
  pending_checks: ['accounts'],
  income_settings: [],
  income_streams: ['non_cash_assets'],
  pre_tax_deductions: [],
  settings: [],
  goals: ['accounts', 'categories', 'credit_cards', 'loans', 'non_cash_assets'],
  csv_import_templates: ['accounts', 'credit_cards'],
  category_monthly_funding: ['categories'],
  user_feature_flags: [],
  ai_conversations: [],
  duplicate_group_reviews: ['transactions', 'accounts', 'credit_cards', 'merchant_groups'],
  plaid_connections: ['queued_imports','automatic_import_setups','accounts','credit_cards'],
  automatic_import_setups: ['accounts', 'credit_cards', 'csv_import_templates'],
  queued_imports: [
    'automatic_import_setups',
    'accounts',
    'credit_cards',
    'categories',
    'csv_import_templates',
  ],
  tags: [],
  transaction_tags: ['tags', 'transactions', 'transaction_splits', 'accounts', 'credit_cards', 'merchant_groups'],
  tag_rules: ['tags'],
  recurring_transactions: ['accounts', 'credit_cards', 'categories', 'merchant_groups'],
  recurring_transaction_matches: [
    'recurring_transactions',
    'transactions',
    'accounts',
    'credit_cards',
    'categories',
    'merchant_groups',
  ],
  recurring_charges: ['transactions'],
  notifications: [],
  category_balance_audit: ['categories', 'transactions', 'accounts', 'credit_cards', 'merchant_groups'],
  account_balance_audit: ['accounts', 'transactions', 'merchant_groups'],
  credit_card_balance_audit: ['credit_cards', 'transactions', 'merchant_groups'],
  loan_balance_audit: ['loans', 'transactions', 'non_cash_assets', 'merchant_groups'],
  asset_value_audit: ['non_cash_assets'],
  net_worth_snapshots: [],
};

export type BackupPayload = {
  version: string;
  created_at: string;
  included_types?: BackupDataType[];
} & Partial<Record<BackupDataType, unknown[]>>;

export function isBackupDataType(value: string): value is BackupDataType {
  return (BACKUP_DATA_TYPES as readonly string[]).includes(value);
}

export function getBackupRecordCount(
  backupData: BackupPayload,
  type: BackupDataType
): number {
  const records = backupData[type];
  return Array.isArray(records) ? records.length : 0;
}

/** Returns data types that have at least one record in the backup file. */
export function getTypesPresentInBackup(backupData: BackupPayload): BackupDataType[] {
  return BACKUP_DATA_TYPES.filter((type) => getBackupRecordCount(backupData, type) > 0);
}

/** With none of these in a backup, what's in the budget stays. The app finds bills by itself, and a bank connection can't be brought back. The other two are in the settings now. */
const KEPT_WHEN_EMPTY: BackupDataType[] = ['recurring_charges', 'plaid_connections', 'income_settings', 'pre_tax_deductions'];

/** The types a backup says something about, even when that's "there were none". A partial one has the others as empty lists too. */
export function getTypesCovered(backupData: BackupPayload): BackupDataType[] {
  return BACKUP_DATA_TYPES.filter((type) => {
    const records = backupData[type];
    return Array.isArray(records) && (records.length > 0 || !KEPT_WHEN_EMPTY.includes(type)) && (backupData.included_types?.includes(type) ?? true);
  });
}

/** What a budget is made of. A restore with all of these puts the budget back, and one without them only puts back what's picked. */
const MAIN_TYPES: BackupDataType[] = ['accounts', 'credit_cards', 'loans', 'non_cash_assets', 'categories', 'transactions', 'transaction_splits', 'transaction_tags', 'imported_transactions', 'imported_transaction_links'];

/** A purchase goes back together with its envelopes and tags. Everything else can go back by itself, and links to what's in the budget now. */
export const RESTORED_TOGETHER: Partial<Record<BackupDataType, BackupDataType[]>> = {
  transactions: ['transaction_splits', 'transaction_tags'],
  transaction_splits: ['transactions', 'transaction_tags'],
};

/** What a file gets along with each type: what that links to, and what it can't go back without. */
const EXPORTED_TOGETHER = Object.fromEntries(BACKUP_DATA_TYPES.map((type) => [type, [...BACKUP_TYPE_DEPENDENCIES[type], ...(RESTORED_TOGETHER[type] ?? [])]])) as Record<BackupDataType, BackupDataType[]>;

/** Links that a restore needs besides BACKUP_TYPE_DEPENDENCIES. A file without them is still fine. */
const ALSO_LINKS_TO: Partial<Record<BackupDataType, BackupDataType[]>> = { accounts: ['goals'], tag_rules: ['categories'], queued_imports: ['tags', 'transactions'] };

/** All that has to be known about a backup to plan a restore. */
export interface BackupContents {
  /** The types it has records of. */
  present: BackupDataType[];
  /** Those, and the ones it says there were none of. */
  covered: BackupDataType[];
  /** Somebody left some of MAIN_TYPES out of it. A backup from an older version of the app may not know about all of them, but that's not the same. */
  partial: boolean;
}

export const contentsOf = (backupData: BackupPayload): BackupContents => ({
  present: getTypesPresentInBackup(backupData),
  covered: getTypesCovered(backupData),
  partial: MAIN_TYPES.some((type) => !(backupData.included_types?.includes(type) ?? true)),
});

export interface RestorePlan {
  /** With "whole", the budget goes back to how it was. With "most" it does too, except for the types that stay. With "some", only what's picked is put back, and what was added since stays. */
  mode: 'whole' | 'most' | 'some';
  /** What's put back. A type the backup has none of is emptied too, unless it's "some". */
  types: BackupDataType[];
}

export function planRestore({ present, covered, partial }: BackupContents, selected: BackupDataType[] = present): RestorePlan {
  const picked = resolveBackupTypeSelection(selected, { limitTo: present, needs: RESTORED_TOGETHER });
  if (partial || MAIN_TYPES.some((type) => present.includes(type) && !picked.includes(type))) return { mode: 'some', types: picked };
  const types = covered.filter((type) => picked.includes(type) || !present.includes(type));
  return { mode: BACKUP_DATA_TYPES.every((type) => types.includes(type) || KEPT_WHEN_EMPTY.includes(type)) ? 'whole' : 'most', types };
}

/** The types a person has now that a restore doesn't touch. */
export const typesThatStay = ({ types }: RestorePlan, { present }: BackupContents) =>
  BACKUP_DATA_TYPES.filter((type) => !types.includes(type) && (present.includes(type) || !KEPT_WHEN_EMPTY.includes(type)));

/** Types that aren't put back, but that the ones in the plan link to. A restore uses these to find the same records in the budget now. */
export function typesToFind({ mode, types }: RestorePlan, present: BackupDataType[]): BackupDataType[] {
  if (mode === 'whole') return [];
  const needs = Object.fromEntries(BACKUP_DATA_TYPES.map((type) => [type, [...BACKUP_TYPE_DEPENDENCIES[type], ...(ALSO_LINKS_TO[type] ?? [])]]));
  return resolveBackupTypeSelection(types, { limitTo: present, needs }).filter((type) => !types.includes(type));
}

interface SelectionOptions {
  limitTo?: BackupDataType[];
  /** What has to be selected along with each type. Without it, that's what goes in a file together. */
  needs?: Partial<Record<BackupDataType, BackupDataType[]>>;
}

/** Expand selected types to include all transitive dependencies, optionally limited to available types. */
export function resolveBackupTypeSelection(
  selected: BackupDataType[],
  { needs = EXPORTED_TOGETHER, ...options }: SelectionOptions = {}
): BackupDataType[] {
  const limitSet = options.limitTo ? new Set(options.limitTo) : null;
  const resolved = new Set<BackupDataType>();

  const addWithDependencies = (type: BackupDataType) => {
    if (limitSet && !limitSet.has(type)) {
      return;
    }
    if (resolved.has(type)) {
      return;
    }
    resolved.add(type);
    for (const dependency of needs[type] ?? []) {
      addWithDependencies(dependency);
    }
  };

  for (const type of selected) {
    addWithDependencies(type);
  }

  return BACKUP_DATA_TYPES.filter((type) => resolved.has(type));
}

/** Returns types that were auto-added because of dependencies (not in original selection). */
export function getAutoIncludedTypes(
  selected: BackupDataType[],
  resolved: BackupDataType[]
): BackupDataType[] {
  const selectedSet = new Set(selected);
  return resolved.filter((type) => !selectedSet.has(type));
}

/** Toggle a type on/off; when enabling, also enables dependencies. When disabling, disables dependents. */
export function toggleBackupTypeSelection(
  current: BackupDataType[],
  type: BackupDataType,
  checked: boolean,
  { limitTo = [...BACKUP_DATA_TYPES], needs = EXPORTED_TOGETHER }: SelectionOptions = {}
): BackupDataType[] {
  const limitSet = new Set(limitTo);
  const currentSet = new Set(current.filter((t) => limitSet.has(t)));

  if (checked) {
    return resolveBackupTypeSelection([...currentSet, type], { limitTo, needs });
  }

  const dependents = getDependents(type, needs).filter((t) => limitSet.has(t));
  for (const dependent of dependents) {
    currentSet.delete(dependent);
  }
  currentSet.delete(type);

  return BACKUP_DATA_TYPES.filter((t) => currentSet.has(t));
}

/** Toggle all types in a group on/off, preserving types required by selections outside the group. */
export function toggleBackupGroupSelection(
  current: BackupDataType[],
  groupTypes: BackupDataType[],
  checked: boolean,
  { limitTo = [...BACKUP_DATA_TYPES], needs = EXPORTED_TOGETHER }: SelectionOptions = {}
): BackupDataType[] {
  const limitSet = new Set(limitTo);
  const groupSet = new Set(groupTypes.filter((t) => limitSet.has(t)));
  const typesInGroup = BACKUP_DATA_TYPES.filter((t) => groupSet.has(t));

  if (typesInGroup.length === 0) {
    return BACKUP_DATA_TYPES.filter((t) => limitSet.has(t) && current.includes(t));
  }

  if (checked) {
    const merged = new Set([
      ...current.filter((t) => limitSet.has(t)),
      ...typesInGroup,
    ]);
    return resolveBackupTypeSelection([...merged], { limitTo, needs });
  }

  const outsideGroup = current.filter((t) => limitSet.has(t) && !groupSet.has(t));
  const requiredByOutside = new Set(resolveBackupTypeSelection(outsideGroup, { limitTo, needs }));

  let result = current.filter((t) => limitSet.has(t));
  for (const type of typesInGroup) {
    if (!requiredByOutside.has(type)) {
      result = toggleBackupTypeSelection(result, type, false, { limitTo, needs });
    }
  }

  return result;
}

export function getBackupGroupCheckState(
  selectedTypes: BackupDataType[],
  groupTypes: BackupDataType[],
  options?: { limitTo?: BackupDataType[] }
): 'checked' | 'unchecked' | 'indeterminate' {
  const limitSet = new Set(options?.limitTo ?? groupTypes);
  const typesInGroup = groupTypes.filter((t) => limitSet.has(t));

  if (typesInGroup.length === 0) {
    return 'unchecked';
  }

  const selectedCount = typesInGroup.filter((t) => selectedTypes.includes(t)).length;
  if (selectedCount === 0) {
    return 'unchecked';
  }
  if (selectedCount === typesInGroup.length) {
    return 'checked';
  }
  return 'indeterminate';
}

function getDependents(type: BackupDataType, needs: NonNullable<SelectionOptions['needs']>): BackupDataType[] {
  const dependents: BackupDataType[] = [];
  for (const candidate of BACKUP_DATA_TYPES) {
    if (doesTypeDependOn(candidate, type, needs)) {
      dependents.push(candidate);
    }
  }
  return dependents;
}

function doesTypeDependOn(type: BackupDataType, dependency: BackupDataType, needs: NonNullable<SelectionOptions['needs']>): boolean {
  const visited = new Set<BackupDataType>();
  const stack = [...(needs[type] ?? [])];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === dependency) {
      return true;
    }
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);
    stack.push(...(needs[current] ?? []));
  }

  return false;
}

export function isFullBackupSelection(
  selected: BackupDataType[],
  available: BackupDataType[] = [...BACKUP_DATA_TYPES]
): boolean {
  const availableSet = new Set(available);
  return available.every((type) => selected.includes(type));
}

/**
 * Leaves only these types in a backup, and what goes along with them. The file only says there were none of something when that was picked too.
 * Otherwise it would look like a whole budget, and restoring it would take out what isn't in it.
 */
export function filterBackupDataByTypes<T extends BackupPayload>(
  backupData: T,
  selectedTypes: BackupDataType[]
): T {
  const kept = resolveBackupTypeSelection(selectedTypes);
  return {
    ...backupData,
    ...Object.fromEntries(BACKUP_DATA_TYPES.filter((type) => !kept.includes(type)).map((type) => [type, []])),
    included_types: kept.filter((type) => backupData.included_types?.includes(type) ?? true),
  };
}

export function listBackupDataTypesForApi(): BackupDataTypeInfo[] {
  return BACKUP_DATA_TYPES.map((type) => BACKUP_DATA_TYPE_INFO[type]);
}

/** Backups didn't hold assets before March 2026. One from then is still whole, unless something in it links to an asset. */
const fromBeforeAssets = (backupData: BackupPayload) => !backupData.included_types && !backupData.non_cash_assets
  && !(['loans', 'income_streams', 'goals'] as const).some((type) => (backupData[type] as { linked_non_cash_asset_id?: number | null }[] | undefined)?.some((record) => record.linked_non_cash_asset_id));

/** Ensure selected import types have required dependency data in the backup file. */
export function validateImportSelection(
  backupData: BackupPayload,
  selected: BackupDataType[]
): { valid: boolean; missingDependencies: BackupDataType[] } {
  // A budget with no cards has none to back up. That's different from a file that left them out.
  const covered = new Set(getTypesCovered(backupData));
  if (fromBeforeAssets(backupData)) covered.add('non_cash_assets');
  const missing = new Set(selected.flatMap((type) => BACKUP_TYPE_DEPENDENCIES[type].filter((dependency) => !covered.has(dependency))));
  return { valid: missing.size === 0, missingDependencies: BACKUP_DATA_TYPES.filter((type) => missing.has(type)) };
}
