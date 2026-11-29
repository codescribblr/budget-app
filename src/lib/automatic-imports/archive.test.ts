import { describe, expect, it } from 'vitest';
import { archivedImportFileName, restoreImportSource } from './archive';

describe('restoring bank import history', () => {
  it('restores an old connection as inactive history and discards its credentials', () => {
    const old = { id: 42, source_type: 'teller', bank_name: 'Bank One', is_active: true,
      source_config: { access_token: 'old-test-token', account_mappings: [{}] }, source_identifier: 'old-enrollment',
      last_error: 'disconnected', target_account_id: 15 };
    const archived = restoreImportSource(old);
    expect(archived).toMatchObject({ id: 42, source_type: 'archived', source_identifier: 'archived-42',
      source_config: {}, integration_name: 'Bank One import history', is_active: false,
      last_error: null, target_account_id: 15 });
    expect(restoreImportSource(archived)).toEqual(archived);
  });
  it.each(['manual', 'email', 'plaid'])('preserves %s imports on restore', source_type => {
    const setup = { id: 43, source_type, source_config: { retain: true }, is_active: true };
    expect(restoreImportSource(setup)).toBe(setup);
  });
  it('only replaces the old generated filename', () => {
    expect(archivedImportFileName('Teller Account Transactions')).toBe('Archived Account Transactions');
    expect(archivedImportFileName('Teller statement.csv')).toBe('Teller statement.csv');
    expect(archivedImportFileName(null)).toBeNull();
  });
});
