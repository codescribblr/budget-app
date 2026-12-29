import type Stripe from 'stripe';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const on = vi.hoisted(() => vi.fn());
const off = vi.hoisted(() => vi.fn());
const notice = vi.hoisted(() => vi.fn(async () => 1));
const db = vi.hoisted(() => ({ rows: [] as Record<string, any>[] }));
vi.mock('@/lib/subscription-access-control', () => ({ enablePremiumAccess: on, disablePremiumAccess: off }));
vi.mock('@/lib/notifications/subscription-helpers', () => ({ createPaymentFailedNotification: notice }));
vi.mock('@/lib/subscription-price-utils', () => ({ getPriceInfoFromStripe: async () => null }));
vi.mock('@/lib/supabase/server', () => ({
  createServiceRoleClient: () => ({
    from: () => ({
      select: () => ({
        eq: (column: string, value: unknown) => ({
          maybeSingle: async () => ({ data: db.rows.find((row) => row[column] === value) ?? null, error: null }),
        }),
      }),
      update: (changes: object) => ({
        eq: async (column: string, value: unknown) => {
          db.rows = db.rows.map((row) => (row[column] === value ? { ...row, ...changes } : row));
          return { error: null };
        },
      }),
      upsert: async (row: Record<string, any>, { onConflict }: { onConflict: string }) => {
        const saved = db.rows.find((other) => other[onConflict] === row[onConflict]);
        db.rows = [...db.rows.filter((other) => other !== saved), { ...saved, ...row }];
        return { error: null };
      },
    }),
  }),
}));
import { handlePlanEvent } from './plan-events';

const plan = (status: string, more = {}) => ({
  id: 'sub_1',
  status,
  customer: 'cus_1',
  items: { data: [{ price: { id: 'price_1' } }] },
  metadata: { user_id: 'person' },
  ...more,
});
const send = (type: string, object: unknown, stripe = {}) =>
  handlePlanEvent({ type, data: { object } } as Stripe.Event, stripe as Stripe);
const saved = (more = {}) => ({ user_id: 'person', tier: 'premium', status: 'active', stripe_subscription_id: 'sub_1', ...more });

beforeEach(() => {
  vi.clearAllMocks();
  db.rows = [];
});

describe('a plan belongs to a person', () => {
  it('starts Premium for the person who paid, whichever budget they had open', async () => {
    const stripe = { subscriptions: { retrieve: async () => plan('trialing', { trial_start: 1_700_000_000, trial_end: 1_705_000_000 }) } };
    await send('checkout.session.completed', { subscription: 'sub_1', metadata: { user_id: 'person' } }, stripe);
    expect(db.rows).toMatchObject([{ user_id: 'person', tier: 'premium', status: 'trialing', trial_start: expect.any(String) }]);
    expect(db.rows[0]).not.toHaveProperty('account_id');
    expect(on).toHaveBeenCalledWith('person');
  });

  it('remembers an earlier free trial when somebody comes back without one', async () => {
    db.rows = [saved({ tier: 'free', status: 'canceled', stripe_subscription_id: 'sub_0', trial_start: 'earlier' })];
    await send('checkout.session.completed', { subscription: 'sub_1', metadata: { user_id: 'person' } }, { subscriptions: { retrieve: async () => plan('active') } });
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({ status: 'active', stripe_subscription_id: 'sub_1', trial_start: 'earlier' });
  });

  it.each([
    ['starts', 'past_due', 'active', on, off],
    ['ends', 'active', 'past_due', off, on],
    ['ends with a trial', 'trialing', 'canceled', off, on],
  ])('changes the tools when Premium %s', async (_what, from, to, called, not) => {
    db.rows = [saved({ status: from })];
    await send('customer.subscription.updated', plan(to));
    expect(db.rows[0].status).toBe(to);
    expect(called).toHaveBeenCalledWith('person');
    expect(not).not.toHaveBeenCalled();
  });

  it('leaves the tools alone while Premium carries on', async () => {
    db.rows = [saved({ status: 'trialing' })];
    await send('customer.subscription.updated', plan('active'));
    expect(on).not.toHaveBeenCalled();
    expect(off).not.toHaveBeenCalled();
  });

  it('turns everything off when the subscription is deleted', async () => {
    db.rows = [saved()];
    await send('customer.subscription.deleted', plan('canceled'));
    expect(db.rows[0]).toMatchObject({ tier: 'free', status: 'canceled' });
    expect(off).toHaveBeenCalledWith('person');
  });

  it('turns the tools off and tells the person when a payment fails', async () => {
    db.rows = [saved()];
    await send('invoice.payment_failed', { subscription: 'sub_1', next_payment_attempt: null });
    expect(db.rows[0].status).toBe('past_due');
    expect(off).toHaveBeenCalledWith('person');
    expect(notice).toHaveBeenCalledWith('person', 'sub_1', undefined);
  });

  it('never lets a second subscription that was set aside end the one that counts', async () => {
    db.rows = [saved(), saved({ user_id: null, stripe_subscription_id: 'sub_2' })];
    await send('customer.subscription.deleted', plan('canceled', { id: 'sub_2' }));
    await send('invoice.payment_failed', { subscription: 'sub_2' });
    expect(db.rows[0]).toMatchObject({ tier: 'premium', status: 'active' });
    expect(off).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
  });
});
