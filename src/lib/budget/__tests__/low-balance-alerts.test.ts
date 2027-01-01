import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkLowBalanceAlerts } from '../budget-alert-check';

const { from, preferences, notify, record, clear } = vi.hoisted(() => ({
  from: vi.fn(), preferences: vi.fn(), notify: vi.fn(), record: vi.fn(), clear: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createServiceRoleClient: () => ({ from }) }));
vi.mock('@/lib/notifications/notification-service', () => ({
  NotificationService: class { getUserPreferences = preferences; },
}));
vi.mock('@/lib/notifications/budget-alert-helpers', () => ({
  createGroupedLowBalanceNotification: notify,
}));
vi.mock('../budget-alert-episode', async (importOriginal) => ({
  ...await importOriginal<typeof import('../budget-alert-episode')>(),
  recordBudgetAlertSent: record,
  clearBudgetAlertEpisode: clear,
}));

const now = new Date('2026-06-15T12:00:00Z');
const active = { active: true, lastNotifiedAt: '2026-06-02T12:00:00Z', lastNotifiedMonth: '2026-06' };
const type = 'budget_low_balance';
const bank = { kind: 'account', accountId: 7, accountName: 'Checking', balance: 42.5, threshold: 100 };
const card = { kind: 'card', accountId: 7, accountName: 'Travel', balance: 15, threshold: 100 };
const inApp = { inAppEnabled: true, emailEnabled: false };
const optIn = { low_balance_choices: { '2:card:7': true } };

let tables: Record<string, Record<string, unknown>[]>;
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now });
  preferences.mockResolvedValue(inApp);
  tables = {
    budget_accounts: [{ id: 2, owner_id: 'owner', deleted_at: null }],
    account_users: [
      { account_id: 2, user_id: 'owner', status: 'active' },
      { account_id: 2, user_id: 'former', status: 'inactive' },
      { account_id: 3, user_id: 'other', status: 'active' },
    ],
    accounts: [
      { account_id: 2, id: 7, name: 'Checking', balance: '42.50' },
      { account_id: 3, id: 9, name: 'Other budget', balance: 1 },
    ],
    credit_cards: [{ account_id: 2, id: 7, name: 'Travel', available_credit: '15', balance: 900 }],
  };
  from.mockImplementation((table: string) => {
    const filter = (key: string, value: unknown) => {
      query.data = query.data.filter(row => row[key] === value);
      return query;
    };
    const query = {
      data: tables[table], select: () => query, eq: filter, is: filter,
      maybeSingle: () => ({ data: query.data[0] }),
    };
    return query;
  });
});
afterEach(() => { vi.useRealTimers(); });

describe('checkLowBalanceAlerts', () => {
  it('alerts on bank accounts by default and waits for card opt-in', async () => {
    expect(await checkLowBalanceAlerts(2)).toEqual({ notificationsSent: 1 });
    expect(preferences.mock.calls).toEqual([['owner', type]]);
    expect(notify.mock.calls).toEqual([['owner', 2, [bank]]]);
    expect(record.mock.calls).toEqual([['owner', type, 2, 'account:7', now]]);
  });

  it('groups the daily scan per member, keeping choices and thresholds scoped to each budget and kind', async () => {
    tables.account_users.push({ account_id: 2, user_id: 'reader', status: 'active' });
    tables.accounts.push({ account_id: 2, id: 8, name: 'Savings', balance: 100 });
    tables.credit_cards.push(
      { account_id: 2, id: 8, name: 'Unknown', available_credit: null },
      { account_id: 2, id: 9, name: 'Paid off', available_credit: 500, balance: 0 },
      { account_id: 3, id: 10, name: 'Other budget', available_credit: 0 },
    );
    preferences.mockImplementation((user: string) => user === 'owner' ? {
      ...inApp,
      settings: {
        low_balance_choices: {
          '3:account:7': false, '2:card:7': true, '2:card:8': true, '2:card:9': true, '2:card:10': true,
        },
        episodes: { '3:card:7': active },
      },
    } : {
      inAppEnabled: false, emailEnabled: true,
      settings: {
        low_balance_threshold: 50,
        low_balance_choices: { '2:account:7': false, '2:card:7': true },
      },
    });
    expect(await checkLowBalanceAlerts(2)).toEqual({ notificationsSent: 2 });
    expect(notify.mock.calls).toEqual([
      ['owner', 2, [bank, card]],
      ['reader', 2, [{ ...card, threshold: 50 }]],
    ]);
    expect(record.mock.calls).toEqual([
      ['owner', type, 2, 'account:7', now],
      ['owner', type, 2, 'card:7', now],
      ['reader', type, 2, 'card:7', now],
    ]);
    expect(clear).not.toHaveBeenCalled();
  });

  it('skips an active alert but allows a new drop after recovery in the same month', async () => {
    preferences.mockResolvedValue({ ...inApp, settings: {
      ...optIn, episodes: { '2:account:7': active, '2:card:7': { ...active, active: false } },
    } });
    await checkLowBalanceAlerts(2);
    expect(notify.mock.calls).toEqual([['owner', 2, [card]]]);
    expect(record.mock.calls).toEqual([['owner', type, 2, 'card:7', now]]);
    expect(clear).not.toHaveBeenCalled();
  });

  it('clears only recovered episodes while muted, including when the balance equals the threshold', async () => {
    preferences.mockResolvedValue({ ...inApp, settings: {
      low_balance_choices: { '2:account:7': false },
      low_balance_threshold: 42.5,
      episodes: { '2:account:7': active, '2:card:7': active },
    } });
    expect(await checkLowBalanceAlerts(2)).toEqual({ notificationsSent: 0 });
    expect(clear.mock.calls).toEqual([['owner', type, 2, 'account:7']]);
    expect(notify).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('stops delivery with both channels off but still clears a recovered card', async () => {
    preferences.mockResolvedValue({ inAppEnabled: false, emailEnabled: false, settings: {
      ...optIn, episodes: { '2:card:7': active },
    } });
    tables.credit_cards[0].available_credit = 200;
    expect(await checkLowBalanceAlerts(2)).toEqual({ notificationsSent: 0 });
    expect(clear.mock.calls).toEqual([['owner', type, 2, 'card:7']]);
    expect(notify).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('checks only the edited card using available credit, even with a matching bank ID', async () => {
    tables.credit_cards.push({ account_id: 2, id: 8, name: 'Rewards', available_credit: 1 });
    preferences.mockResolvedValue({ ...inApp, settings: {
      low_balance_choices: { '2:card:7': true, '2:card:8': true },
    } });
    await checkLowBalanceAlerts(2, { kind: 'card', accountId: 7 });
    expect(from).not.toHaveBeenCalledWith('accounts');
    expect(notify.mock.calls).toEqual([['owner', 2, [card]]]);
    expect(record.mock.calls).toEqual([['owner', type, 2, 'card:7', now]]);
  });

  it('honors a drop to zero available credit and falls back to $100 for an invalid threshold', async () => {
    preferences.mockResolvedValue({ ...inApp, settings: { ...optIn, low_balance_threshold: -1 } });
    tables.credit_cards[0].available_credit = 150;
    await checkLowBalanceAlerts(2, { kind: 'card', accountId: 7, previousBalance: 150, newBalance: 0 });
    expect(notify.mock.calls).toEqual([['owner', 2, [{ ...card, balance: 0 }]]]);
  });

  it('uses the new bank balance for edits and respects an explicit zero threshold', async () => {
    tables.accounts.push({ account_id: 2, id: 8, name: 'Savings', balance: -1 });
    preferences.mockResolvedValue({ ...inApp, settings: { ...optIn, low_balance_threshold: 0 } });
    expect(await checkLowBalanceAlerts(2, { accountId: 7, newBalance: 0 })).toEqual({ notificationsSent: 0 });
    await checkLowBalanceAlerts(2, { accountId: 7, newBalance: -0.01 });
    expect(from).not.toHaveBeenCalledWith('credit_cards');
    expect(notify.mock.calls).toEqual([['owner', 2, [{ ...bank, balance: -0.01, threshold: 0 }]]]);
    expect(record.mock.calls).toEqual([['owner', type, 2, 'account:7', now]]);
  });
});
