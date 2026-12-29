interface ImportSource { id: number; source_type: string; bank_name?: string | null; integration_name?: string | null }

/** A source nothing comes in from anymore. It keeps its ID for its import history. */
export const archiveImportSource = <T extends ImportSource>(setup: T) => setup.source_type === 'archived' ? setup : {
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

/** Older backups may contain a retired bank connection. */
export const restoreImportSource = <T extends ImportSource>(setup: T) => setup.source_type === 'teller' ? archiveImportSource(setup) : setup;

export function archivedImportFileName(name: string | null | undefined) {
  return name === 'Teller Account Transactions' ? 'Archived Account Transactions' : name;
}
