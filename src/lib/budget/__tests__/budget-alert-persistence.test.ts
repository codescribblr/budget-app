import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearBudgetAlertEpisode, recordBudgetAlertSent } from '../budget-alert-episode';

const db = vi.hoisted(() => ({
  read: vi.fn(), defaults: vi.fn(), update: vi.fn(), insert: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServiceRoleClient: () => ({
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let changes: unknown;
      const query = {
        eq(key: string, value: unknown) {
          filters[key] = value;
          return query;
        },
        select: () => changes ? db.update(changes, filters) : query,
        maybeSingle: () => db.read(table, filters),
        single: () => db.defaults(table, filters),
        update(patch: unknown) {
          changes = patch;
          return query;
        },
        insert: db.insert,
      };
      return query;
    },
  }),
}));

const key = '2:account:7';
const args = ['reader', 'budget_low_balance', 2, 'account:7'] as const;
const date = new Date('2026-05-15T12:00:00Z');
const sent = { active: true, lastNotifiedAt: date.toISOString(), lastNotifiedMonth: '2026-05' };
const row = (revision: string, settings: object = {}) => ({ data: { id: 9, revision, settings } });
const concurrentSettings = {
  low_balance_threshold: 0,
  choices: { '2:card:7': false },
  episodes: { '2:card:7': sent, '5:account:7': sent },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z') });
  db.read.mockResolvedValue({ data: null });
  db.defaults.mockResolvedValue({
    data: { default_email_enabled: false, default_in_app_enabled: true, default_push_enabled: false },
  });
  db.insert.mockResolvedValue({ error: null });
  db.update.mockResolvedValue({ data: [{ id: 9 }] });
});
afterEach(() => { vi.useRealTimers(); });

describe('budget alert episode persistence', () => {
  it('reapplies only this episode after a preference or another budget changed', async () => {
    db.read.mockResolvedValueOnce(row('old')).mockResolvedValueOnce(row('new', concurrentSettings));
    db.update.mockResolvedValueOnce({ data: [] });
    await recordBudgetAlertSent(...args, date);
    expect(db.read).toHaveBeenCalledWith('user_notification_preferences', {
      user_id: 'reader', notification_type_id: 'budget_low_balance',
    });
    expect(db.update.mock.calls.map(([, filters]) => filters)).toEqual([
      { id: 9, revision: 'old' }, { id: 9, revision: 'new' },
    ]);
    expect(db.update.mock.calls[1][0]).toEqual({
      updated_at: expect.any(String),
      settings: { ...concurrentSettings, episodes: { ...concurrentSettings.episodes, [key]: sent } },
    });
  });

  it('uses the type defaults and the actual send month on first insert', async () => {
    await recordBudgetAlertSent(...args, date);
    expect(db.defaults).toHaveBeenCalledWith('notification_types', { id: args[1] });
    expect(db.insert).toHaveBeenCalledWith({
      user_id: 'reader', notification_type_id: args[1],
      email_enabled: false, in_app_enabled: true, push_enabled: false,
      settings: { episodes: { [key]: sent } },
    });
  });

  it('merges into a preference created by another writer during the first insert', async () => {
    db.read.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce(row('created', concurrentSettings));
    db.insert.mockResolvedValueOnce({ error: { code: '23505' } });
    await recordBudgetAlertSent(...args, date);
    expect(db.insert).toHaveBeenCalledTimes(1);
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({
      settings: { ...concurrentSettings, episodes: { ...concurrentSettings.episodes, [key]: sent } },
    }), { id: 9, revision: 'created' });
  });

  it('clears just the active episode, preserving its history and other preferences', async () => {
    db.read.mockResolvedValue(row('active', {
      ...concurrentSettings, episodes: { ...concurrentSettings.episodes, [key]: sent },
    }));
    await clearBudgetAlertEpisode(...args);
    expect(db.update.mock.calls[0][0].settings).toEqual({
      ...concurrentSettings, episodes: { ...concurrentSettings.episodes, [key]: { ...sent, active: false } },
    });
  });

  it('skips absent and inactive episodes, including one cleared during a retry', async () => {
    await clearBudgetAlertEpisode(...args);
    db.read.mockResolvedValueOnce(row('inactive', { episodes: { [key]: { active: false } } }));
    await clearBudgetAlertEpisode(...args);
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    db.read.mockResolvedValueOnce(row('active', { episodes: { [key]: sent } }))
      .mockResolvedValueOnce(row('cleared', { episodes: { [key]: { active: false } } }));
    db.update.mockResolvedValueOnce({ data: [] });
    await clearBudgetAlertEpisode(...args);
    expect(db.update).toHaveBeenCalledTimes(1);
  });

  it('does not replace a more recent send with an older one', async () => {
    db.read.mockResolvedValue(row('newer', { episodes: { [key]: sent } }));
    await recordBudgetAlertSent(...args, new Date('2026-04-15'));
    expect(db.update).not.toHaveBeenCalled();
  });

  it('does not clear an alert sent after the recovery check began', async () => {
    db.read.mockResolvedValueOnce(row('old', { episodes: { [key]: sent } }))
      .mockResolvedValueOnce(row('new', { episodes: { [key]: { active: true, lastNotifiedAt: '2026-06-15T12:00:01Z' } } }));
    db.update.mockResolvedValueOnce({ data: [] });
    await clearBudgetAlertEpisode(...args);
    expect(db.update).toHaveBeenCalledTimes(1);
  });

  it('stops after repeated revision conflicts without an unguarded write', async () => {
    db.read.mockResolvedValue(row('contested'));
    db.update.mockResolvedValue({ data: [] });
    await expect(recordBudgetAlertSent(...args, date)).rejects.toThrow('kept changing');
    expect(db.update).toHaveBeenCalledTimes(5);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('propagates failed reads and non-conflict write errors immediately', async () => {
    const error = { code: '42501' };
    db.read.mockResolvedValueOnce({ error });
    await expect(recordBudgetAlertSent(...args, date)).rejects.toBe(error);
    expect(db.insert).not.toHaveBeenCalled();
    db.insert.mockResolvedValue({ error });
    await expect(recordBudgetAlertSent(...args, date)).rejects.toBe(error);
    expect(db.insert).toHaveBeenCalledTimes(1);
    db.read.mockResolvedValueOnce(row('initial'));
    db.update.mockResolvedValueOnce({ error });
    await expect(recordBudgetAlertSent(...args, date)).rejects.toBe(error);
    expect(db.update).toHaveBeenCalledTimes(1);
  });
});
