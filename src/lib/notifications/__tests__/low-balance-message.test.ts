import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotificationData } from '../types';
import { createGroupedLowBalanceNotification, type LowBalanceAccountItem } from '../budget-alert-helpers';
import { buildNotificationMessageHtml } from '../email-message-formatter';

const notify = vi.hoisted(() => vi.fn<(data: NotificationData) => Promise<number>>());
vi.mock('../notification-service', () => ({
  NotificationService: class {
    createNotification = notify;
  },
}));

const bank: LowBalanceAccountItem = { kind: 'account', accountId: 7, accountName: 'Checking', balance: 42, threshold: 100 };
const card: LowBalanceAccountItem = { kind: 'card', accountId: 7, accountName: 'Travel <Gold> & Miles', balance: 15.25, threshold: 80 };

async function format(items: LowBalanceAccountItem[]) {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://budget.example.com');
  notify.mockReset().mockResolvedValue(5);
  await createGroupedLowBalanceNotification('reader', 8, items);
  expect(notify).toHaveBeenCalledOnce();
  const [data] = notify.mock.calls[0];
  expect(data).toMatchObject({
    userId: 'reader',
    budgetAccountId: 8,
    notificationTypeId: 'budget_low_balance',
    actionUrl: 'https://budget.example.com/accounts',
  });
  return { ...data, html: buildNotificationMessageHtml(data.notificationTypeId, data.message, data.metadata) };
}

afterEach(() => vi.unstubAllEnvs());

describe('low balance notifications', () => {
  it('preserves the existing bank alert text and metadata', async () => {
    const single = await format([bank]);
    expect(single.title).toBe('Low balance: Checking');
    expect(single.message).toBe('Checking balance is $42.00, below your $100.00 alert threshold.');
    expect(single.metadata).toEqual({ accounts: [{ account_id: 7, account_name: 'Checking', balance: 42, threshold: 100 }] });
    const group = await format([bank, { ...bank, accountId: 8, accountName: 'Savings' }]);
    expect(group.title).toBe('2 accounts have low balances');
    expect(group.message).toBe('These accounts are below your alert threshold:\nChecking: $42.00 (threshold: $100.00)\nSavings: $42.00 (threshold: $100.00)');
    expect(group.html).toContain('>Balance</th>');
    expect(group.html).not.toContain('Available credit');
  });

  it('describes one card by its available credit and escapes the card name in email', async () => {
    const { title, message, html } = await format([card]);
    expect(title).toBe('Low available credit on Travel <Gold> & Miles');
    expect(message).toContain('$15.25 in available credit');
    expect(message).toContain('$80.00');
    expect(html).toContain('Travel &lt;Gold&gt; &amp; Miles');
    expect(html).not.toContain('<table');
  });

  it('uses only a credit table for several cards', async () => {
    const { title, message, html } = await format([card, { ...card, accountId: 11, accountName: 'Rewards', balance: 0 }]);
    expect(title).toBe('2 cards have low available credit');
    expect(message).toContain('Rewards — available credit $0.00');
    expect(html.match(/<table/g)).toHaveLength(1);
    expect(html).toContain('>Available credit</th>');
    expect(html).not.toContain('>Balance</th>');
  });

  it('keeps the meanings, names and IDs separate for a bank account and a card with the same ID', async () => {
    const { title, message, metadata, html } = await format([{ ...bank, accountName: 'A & B' }, card]);
    expect(title).toContain('available credit');
    expect(message).toContain('A & B — balance $42.00');
    expect(message).toContain('Travel <Gold> & Miles — available credit $15.25');
    expect(metadata?.accounts).toEqual([
      { account_id: 7, account_name: 'A & B', balance: 42, threshold: 100 },
      { credit_card_id: 7, account_name: 'Travel <Gold> & Miles', available_credit: 15.25, threshold: 80 },
    ]);
    const tables = html.replace(/\s+/g, ' ').split('<table').slice(1);
    expect(tables).toHaveLength(2);
    expect(tables[0]).toMatch(/>Balance<.*A &amp; B.*\$42\.00.*\$100\.00/);
    expect(tables[1]).toMatch(/>Available credit<.*Travel &lt;Gold&gt; &amp; Miles.*\$15\.25.*\$80\.00/);
    expect(html).not.toContain('<Gold>');
  });
});
