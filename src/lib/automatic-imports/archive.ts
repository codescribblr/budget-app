/** Older backups may contain a retired bank connection. Keep the setup ID for its import history. */
export function restoreImportSource<T extends { id: number; source_type: string; bank_name?: string | null }>(setup: T) {
  if (setup.source_type !== 'teller') return setup;
  return {
    ...setup,
    source_type: 'archived',
    source_identifier: `archived-${setup.id}`,
    source_config: {},
    is_active: false,
    integration_name: `${setup.bank_name || 'Bank'} import history`,
    account_numbers: null,
    last_error: null,
    error_count: 0,
    estimated_monthly_cost: null,
    last_month_transaction_count: 0,
  };
}

export function archivedImportFileName(name: string | null | undefined) {
  return name === 'Teller Account Transactions' ? 'Archived Account Transactions' : name;
}
