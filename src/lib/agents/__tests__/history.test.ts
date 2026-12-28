import { describe, expect, it } from 'vitest';
import { describeChanges } from '../history';

type Row = Parameters<typeof describeChanges>[0][number];
const row = (values: Partial<Row>): Row => ({
  id: 1, table_name: 'categories', record_id: '1', parent_id: null, record_name: 'Groceries', operation: 'changed', before: null, after: null, names: {}, ...values,
});

describe('what the record says changed', () => {
  it('puts a moved transaction and its envelope on one line, before the balances that followed', () => {
    const names = { 'categories:1': 'Groceries', 'categories:2': 'Gas' };
    const part = { table_name: 'transaction_splits', parent_id: 7, record_name: 'SHELL OIL', names };
    expect(
      describeChanges([
        row({ before: { current_balance: 10 }, after: { current_balance: 40 } }),
        row({ ...part, record_id: '70', operation: 'removed', before: { category_id: 1, amount: 30 } }),
        row({ ...part, record_id: '71', operation: 'added', after: { category_id: 2, amount: 30 } }),
      ])
    ).toEqual([
      { kind: 'Transaction', name: 'SHELL OIL', operation: 'changed', fields: [{ field: 'Envelope', before: 'Groceries', after: 'Gas' }] },
      { kind: 'Envelope', name: 'Groceries', operation: 'changed', fields: [{ field: 'Balance', before: '$10.00', after: '$40.00' }] },
    ]);
  });

  it('shows where a record started and ended when it changed more than once', () => {
    expect(
      describeChanges([
        row({ before: { current_balance: 100 }, after: { current_balance: 60 } }),
        row({ record_name: 'Food', before: { name: 'Groceries' }, after: { name: 'Food' } }),
        row({ record_name: 'Food', before: { current_balance: 60 }, after: { current_balance: 75.5 } }),
      ])
    ).toEqual([
      { kind: 'Envelope', name: 'Food', operation: 'changed', fields: [{ field: 'Balance', before: '$100.00', after: '$75.50' }, { field: 'Name', before: 'Groceries', after: 'Food' }] },
    ]);
    expect(describeChanges([row({ before: { current_balance: 1 }, after: { current_balance: 2 } }), row({ before: { current_balance: 2 }, after: { current_balance: 1 } })])).toEqual([]);
  });

  it('keeps every value of something that was removed', () => {
    expect(describeChanges([row({ table_name: 'tags', record_name: 'Trip', operation: 'removed', before: { name: 'Trip', color: 'blue' } })])).toEqual([
      { kind: 'Tag', name: 'Trip', operation: 'removed', fields: [{ field: 'Color', before: 'blue', after: null }] },
    ]);
  });

  it('calls a removed transaction by its own name', () => {
    const transaction = row({ table_name: 'transactions', record_id: '7', record_name: 'SHELL OIL', operation: 'removed', before: { description: 'SHELL OIL', total_amount: 30 } });
    const part = row({ table_name: 'transaction_splits', record_id: '70', parent_id: 7, record_name: 'Gas', operation: 'removed', before: { category_id: 2, amount: 30 }, names: { 'categories:2': 'Gas' } });
    for (const rows of [[transaction, part], [part, transaction]]) {
      expect(describeChanges(rows)).toMatchObject([{ kind: 'Transaction', name: 'SHELL OIL', operation: 'removed' }]);
    }
  });

  it('tells the owner what a note says, but only tells an agent that it changed', () => {
    const rows = [row({ table_name: 'goals', record_name: 'Bike', before: { notes: null }, after: { notes: 'For Sam' } })];
    expect(describeChanges(rows)[0].fields).toEqual([{ field: 'Notes', before: null, after: 'For Sam' }]);
    expect(describeChanges(rows, { forAgent: true })[0].fields).toEqual([{ field: 'Notes', before: null, after: 'Private' }]);
  });
});
