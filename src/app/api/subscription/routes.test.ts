import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  own: vi.fn(), covering: vi.fn(), owner: vi.fn(), on: vi.fn(), off: vi.fn(), saved: vi.fn(),
  stripe: {
    customers: { create: vi.fn(), list: vi.fn() },
    checkout: { sessions: { create: vi.fn(), list: vi.fn(), expire: vi.fn() } },
    billingPortal: { sessions: { create: vi.fn() } },
    subscriptions: { list: vi.fn() },
  },
}));
vi.mock('@/lib/supabase-queries', () => ({ getAuthenticatedUser: async () => ({ user: { id: 'person', email: 'person@example.test' } }) }));
vi.mock('@/lib/account-context', () => ({ getActiveAccountId: async () => 7 }));
vi.mock('@/lib/api-helpers', () => ({ checkOwnerAccess: m.owner }));
vi.mock('@/lib/stripe', () => ({ getStripe: () => m.stripe }));
vi.mock('@/lib/subscription-price-utils', () => ({ getPriceInfoFromStripe: async () => null }));
vi.mock('@/lib/subscription-access-control', () => ({ enablePremiumAccess: m.on, disablePremiumAccess: m.off }));
vi.mock('@/lib/subscription-utils', async (original) => ({
  ...(await original<typeof import('@/lib/subscription-utils')>()),
  getOwnSubscription: m.own, getUserSubscription: m.covering, getOrCreateStripeCustomer: async () => 'cus_1',
}));
vi.mock('@/lib/supabase/server', () => ({
  createServiceRoleClient: () => ({
    from: () => ({
      upsert: (row: object) => (m.saved(row), { select: () => ({ single: async () => ({ data: row, error: null }) }) }),
      update: (row: object) => ({ eq: async () => (m.saved(row), { error: null }) }),
    }),
  }),
}));
import { POST as checkout } from './create-checkout-session/route';
import { POST as portal } from './create-portal-session/route';
import { GET as status } from './status/route';
import { POST as sync } from './sync/route';

const post = () => new Request('https://example.test', { method: 'POST', body: '{}' });
const plan = (more = {}) => ({ user_id: 'person', tier: 'premium', status: 'active', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', ...more });
const trialDays = () => m.stripe.checkout.sessions.create.mock.calls[0][0].subscription_data.trial_period_days;

beforeEach(() => {
  vi.resetAllMocks();
  m.owner.mockResolvedValue(null);
  m.own.mockResolvedValue(null);
  m.stripe.checkout.sessions.list.mockResolvedValue({ data: [] });
  m.stripe.checkout.sessions.create.mockResolvedValue({ id: 'cs_1', url: 'https://pay.example.test' });
  m.stripe.billingPortal.sessions.create.mockResolvedValue({ url: 'https://billing.example.test' });
});

describe('starting Premium', () => {
  it('gives one free trial, then none', async () => {
    expect((await checkout(post())).status).toBe(200);
    expect(trialDays()).toBe(60);
    m.stripe.checkout.sessions.create.mockClear();
    m.own.mockResolvedValue(plan({ tier: 'free', status: 'canceled', trial_start: '2026-01-01' }));
    expect((await checkout(post())).status).toBe(200);
    expect(trialDays()).toBeUndefined();
  });

  it.each([['active'], ['trialing'], ['past_due'], ['unpaid']])('never sells a second plan to somebody whose plan is %s', async (is) => {
    m.own.mockResolvedValue(plan({ status: is }));
    expect((await checkout(post())).status).toBe(409);
    expect(m.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('closes a checkout left open in another tab', async () => {
    m.stripe.checkout.sessions.list.mockResolvedValue({ data: [{ id: 'cs_old' }] });
    await checkout(post());
    expect(m.stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_old');
  });

  it("isn't for a budget somebody else owns", async () => {
    m.owner.mockResolvedValue(Response.json({}, { status: 403 }));
    expect((await checkout(post())).status).toBe(403);
    expect(m.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

it("opens only the signed-in person's own billing", async () => {
  m.covering.mockResolvedValue(plan({ user_id: 'someone else', stripe_customer_id: 'cus_theirs' }));
  expect((await portal(post())).status).toBe(404);
  m.own.mockResolvedValue(plan());
  expect((await portal(post())).status).toBe(200);
  expect(m.stripe.billingPortal.sessions.create).toHaveBeenCalledWith(expect.objectContaining({ customer: 'cus_1' }));
});

it("tells somebody who shares a budget that it has Premium, not how its owner pays", async () => {
  m.covering.mockResolvedValue(plan({ user_id: 'someone else', status: 'trialing', trial_end: '2030-01-01' }));
  const { subscription } = await (await status()).json();
  expect(subscription).toMatchObject({ tier: 'premium', status: 'active', stripe_customer_id: null, trial_end: null });
  m.covering.mockResolvedValue(plan());
  expect((await (await status()).json()).subscription).toMatchObject({ stripe_customer_id: 'cus_1' });
});

describe('asking Stripe', () => {
  const found = (id: string, is: string, user = 'person') => ({ id, status: is, customer: 'cus_1', items: { data: [] }, metadata: { user_id: user } });

  it('uses the subscription that works, and only turns the tools on when Premium starts', async () => {
    m.own.mockResolvedValue(plan({ tier: 'free', status: 'canceled' }));
    m.stripe.subscriptions.list.mockResolvedValue({ data: [found('old', 'canceled'), found('new', 'active')] });
    await sync();
    expect(m.saved).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'person', stripe_subscription_id: 'new', tier: 'premium' }));
    expect(m.on).toHaveBeenCalledWith('person');
    m.on.mockClear();
    m.own.mockResolvedValue(plan());
    await sync();
    expect(m.on).not.toHaveBeenCalled();
  });

  it('turns the tools off when the payment is late', async () => {
    m.own.mockResolvedValue(plan());
    m.stripe.subscriptions.list.mockResolvedValue({ data: [found('sub_1', 'past_due')] });
    expect(await (await sync()).json()).toMatchObject({ requiresBillingUpdate: true });
    expect(m.off).toHaveBeenCalledWith('person');
  });

  it("ignores a subscription that belongs to somebody else", async () => {
    m.stripe.customers.list.mockResolvedValue({ data: [{ id: 'cus_1' }] });
    m.stripe.subscriptions.list.mockResolvedValue({ data: [found('theirs', 'active', 'someone else')] });
    expect((await sync()).status).toBe(404);
    expect(m.saved).not.toHaveBeenCalled();
  });

  it('keeps Premium that never came from Stripe', async () => {
    m.own.mockResolvedValue(plan({ stripe_subscription_id: null }));
    m.stripe.subscriptions.list.mockResolvedValue({ data: [] });
    expect((await sync()).status).toBe(404);
    expect(m.off).not.toHaveBeenCalled();
  });
});
