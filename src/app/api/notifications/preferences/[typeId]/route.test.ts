import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, PATCH } from './route';

const db = vi.hoisted(() => ({
  from: vi.fn(), preferences: vi.fn(), rpc: vi.fn(), activeBudget: vi.fn(),
}));
vi.mock('@/lib/supabase-queries', () => ({
  getAuthenticatedUser: async () => ({ user: { id: 'reader' }, supabase: { rpc: db.rpc } }),
}));
vi.mock('@/lib/account-context', () => ({ getActiveAccountId: db.activeBudget }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ from: db.from }),
  createServiceRoleClient: () => ({ from: db.preferences }),
}));
vi.mock('@/lib/email-utils', () => ({}));
vi.mock('@/lib/push-notification-sender', () => ({}));

const typeId = 'budget_low_balance';
const context = { params: Promise.resolve({ typeId }) };
const url = 'https://jarback.test/api/notifications/preferences/' + typeId;
const revision = '6f089908-8424-40f5-95ae-081d90009361';
const nextRevision = '64ac6442-3de7-4ce4-a6eb-768807aab599';
const account = { kind: 'account', id: 7, budgetId: 12, enabled: false };
const card = { ...account, kind: 'card', enabled: true };
const settings = {
  low_balance_threshold: 0,
  episodes: { '12:account:7': { active: true, lastNotifiedAt: '2026-06-15T12:00:00Z' } },
  low_balance_choices: { '15:account:7': false, '12:card:8': true },
};
const row = { revision, settings, email_enabled: false, in_app_enabled: true, push_enabled: false };
const target = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() };
const prefs = { select: vi.fn(), eq: vi.fn(), single: vi.fn() };

function patch(lowBalanceChoice: unknown, extra: Record<string, unknown> = {}) {
  return PATCH(new NextRequest(url, {
    method: 'PATCH',
    body: JSON.stringify({ expectedUserId: 'reader', expectedRevision: revision, lowBalanceChoice, ...extra }),
  }), context);
}

describe('personal low balance alert choices', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.activeBudget.mockResolvedValue(12);
    db.from.mockReturnValue(target);
    db.preferences.mockReturnValue(prefs);
    for (const query of [target, prefs]) {
      query.select.mockReturnThis();
      query.eq.mockReturnThis();
    }
    target.maybeSingle.mockResolvedValue({ data: { id: 7 }, error: null });
    prefs.single.mockResolvedValue({ data: row, error: null });
    db.rpc.mockResolvedValue({ data: { status: 'saved', record: { revision: nextRevision } }, error: null });
  });

  it('returns the signed-in member’s settings, revision and active budget', async () => {
    const response = await GET(new NextRequest(url), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      userId: 'reader', budgetId: 12,
      preferences: { revision, settings, emailEnabled: false, inAppEnabled: true, pushEnabled: false },
    });
    expect(db.preferences).toHaveBeenCalledWith('user_notification_preferences');
    expect(prefs.eq).toHaveBeenCalledWith('user_id', 'reader');
    expect(prefs.eq).toHaveBeenCalledWith('notification_type_id', typeId);
  });

  it.each([
    { choice: account, table: 'accounts', key: '12:account:7', other: '12:card:7' },
    { choice: card, table: 'credit_cards', key: '12:card:7', other: '12:account:7' },
  ])('changes only the selected $table alert and restores its default', async ({ choice, table, key, other }) => {
    const original = { ...settings.low_balance_choices, [other]: !choice.enabled };
    const changed = { ...original, [key]: choice.enabled };
    for (const [enabled, before, after] of [
      [choice.enabled, original, changed],
      [!choice.enabled, changed, original],
    ] as const) {
      prefs.single.mockResolvedValueOnce({ data: { ...row, settings: { ...settings, low_balance_choices: before } } });
      const response = await patch({ ...choice, enabled }, { emailEnabled: true, settings: {} });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ userId: 'reader', success: true, revision: nextRevision });
      expect(db.from).toHaveBeenCalledWith(table);
      expect(target.eq).toHaveBeenCalledWith('account_id', 12);
      expect(target.eq).toHaveBeenCalledWith('id', 7);
      expect(db.rpc).toHaveBeenLastCalledWith('save_personal_preferences', {
        p_kind: 'notification', p_type_id: typeId, p_revision: revision,
        p_patch: { settings: { ...settings, low_balance_choices: after } },
      });
    }
  });

  it('allows a card opt-in before the first personal preference exists', async () => {
    prefs.single.mockResolvedValueOnce({ data: null, error: { code: 'PGRST116' } })
      .mockResolvedValueOnce({ data: { default_email_enabled: true, default_in_app_enabled: true } });
    expect((await patch(card, { expectedRevision: null })).status).toBe(200);
    expect(db.rpc).toHaveBeenCalledWith('save_personal_preferences', {
      p_kind: 'notification', p_type_id: typeId, p_revision: null,
      p_patch: { settings: { low_balance_choices: { '12:card:7': true } } },
    });
  });

  it('blocks a different login or active budget before looking up the target', async () => {
    expect((await patch(card, { expectedUserId: 'other' })).status).toBe(409);
    db.activeBudget.mockResolvedValue(15);
    expect((await patch(account)).status).toBe(409);
    expect(db.from).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('rejects an outdated revision before writing', async () => {
    const response = await patch(card, { expectedRevision: nextRevision });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'STALE_RECORD' });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('reports a conflicting change made between reading and saving', async () => {
    const latest = { revision: nextRevision };
    db.rpc.mockResolvedValueOnce({ data: { status: 'conflict', latest }, error: null });
    const response = await patch(account);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'STALE_RECORD', latest });
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    { id: 0 }, { id: 1.5 }, { id: '7' }, { budgetId: -1 }, { kind: 'other' }, { enabled: 'false' },
  ])('rejects malformed choices (%j)', async (invalid) => {
    expect((await patch({ ...account, ...invalid })).status).toBe(400);
    expect(db.from).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it.each([account, card])('rejects a missing $kind in this budget', async (choice) => {
    target.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect((await patch(choice)).status).toBe(404);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
