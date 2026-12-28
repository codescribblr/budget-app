import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExternalTransactionCreate } from '../create-transaction';

describe('buildExternalTransactionCreate', () => {
  it('maps amount and category_id onto a split', () => {
    const plan = buildExternalTransactionCreate(
      {
        description: 'Coffee',
        amount: 4.5,
        date: '2026-08-28',
        category_id: 9,
        merchant: 'Starbucks',
        notes: 'ignored',
      }
    );

    assert.deepEqual(plan, {
      description: 'Coffee',
      date: '2026-08-28',
      account_id: null,
      credit_card_id: null,
      transaction_type: 'expense',
      is_historical: false,
      splits: [{ category_id: 9, amount: 4.5 }],
    });
  });

  it('uses splits when provided and keeps a past transaction past', () => {
    const plan = buildExternalTransactionCreate(
      {
        description: 'Split dinner',
        amount: 999,
        date: '2026-08-28',
        transaction_type: 'expense',
        is_historical: true,
        splits: [
          { category_id: 1, amount: 20 },
          { category_id: 2, amount: 15 },
        ],
      }
    );

    assert.deepEqual(plan.splits, [{ category_id: 1, amount: 20 }, { category_id: 2, amount: 15 }]);
    assert.equal(plan.is_historical, true);
  });

  it('rejects a body with no category and no splits', () => {
    assert.throws(
      () =>
        buildExternalTransactionCreate(
          { description: 'No category', amount: 10, date: '2026-08-28' }
        ),
      /splits, or category_id and amount/
    );
  });

  it('rejects linking both a bank account and a credit card', () => {
    assert.throws(
      () =>
        buildExternalTransactionCreate(
          {
            description: 'Bad',
            amount: 10,
            date: '2026-08-28',
            category_id: 1,
            account_id: 3,
            credit_card_id: 4,
          }
        ),
      /both an account and a credit card/
    );
  });
});
