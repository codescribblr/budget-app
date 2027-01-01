import { describe, expect, it } from "vitest";
import type { DashboardActivity } from "../dashboard-activity";
import { summarizeDashboardActivity, type ActivityTransaction } from "../dashboard-activity";
import { chargeType, comingUp, comingUpWords, envelopeLine, usualEnvelopes, worthALook, type ComingUp } from "../home-envelopes";
import { homeStatus } from "../home-status";
import type { RecurringCharge } from "../recurring-charges/types";
import type { Account, Category } from "../types";

const today = "2026-12-28";
const envelope = (id: number, current_balance: number, extra: Partial<Category> = {}): Category =>
  ({ id, name: `Envelope ${id}`, current_balance, monthly_amount: 100, sort_order: id, is_system: false, created_at: "", updated_at: "", ...extra });
const quiet: DashboardActivity = {
  accountCounts: {}, missed: {}, latestPurchase: "2026-12-26", paycheckDate: null, expectedSpending: {}, waiting: 0, used: [], pinned: [], spending: [],
};
const pay = (cents: number, date: string, categoryId = 1): ComingUp => ({ chargeId: 1, categoryId, name: "Karate", type: "payment", varies: false, cents, date });

describe("envelope lines", () => {
  const line = (balance: number, charges: ComingUp[], { day = today, funded = 100, monthly = 100, activity = quiet } = {}) =>
    envelopeLine(envelope(1, balance, { monthly_amount: monthly }), {
      charges, activity, today: day, funding: { month: `${day.slice(0, 7)}-01`, categories: [{ categoryId: 1, fundedAmount: funded, remainingToFund: 0, targetAmount: 0 }] },
    });

  it("says nothing when there's nothing to say, and only what's coming up when it fits", () => {
    expect(line(50, [])).toMatchObject({ note: null, problem: null, tone: null });
    expect(line(50, [pay(5000, "2027-01-02")])).toMatchObject({ note: "Regular Karate payment: $50.00 expected Jan 2", problem: null, tone: null });
    expect(line(50, [pay(9900, "2027-01-02", 2)])).toMatchObject({ note: null });
  });
  it("tells a charge next month's funding covers from one it doesn't", () => {
    expect(line(50, [pay(15000, "2027-01-02")])).toMatchObject({ problem: "Covered once you fund January", tone: "wait", month: "January" });
    expect(line(50, [pay(15001, "2027-01-02")])).toMatchObject({ problem: "$0.01 short, even after January’s funding", tone: "short" });
  });
  it("doesn't count next month's funding toward a charge due this month", () => {
    expect(line(50, [pay(6000, "2026-12-30")])).toMatchObject({ problem: "$10.00 short", tone: "short" });
    // Together they need more than the balance and January's $100.
    expect(line(50, [pay(4000, "2026-12-30"), pay(12000, "2027-01-03")])).toMatchObject({ note: "2 Karate payments: $160.00 expected by Jan 3", problem: "$10.00 short, even after January’s funding" });
  });
  it("counts what's left to fund this month", () => {
    expect(line(0, [pay(9000, "2027-01-02")], { day: "2027-01-01", funded: 0 })).toMatchObject({ problem: "Covered once you fund January", tone: "wait" });
    expect(line(0, [pay(9000, "2027-01-02")], { day: "2027-01-01", funded: 100 })).toMatchObject({ problem: "$90.00 short", tone: "short" });
  });
  it("puts over budget first", () => {
    expect(line(-5, [pay(5000, "2027-01-02")])).toMatchObject({ note: "Regular Karate payment: $50.00 expected Jan 2", problem: "Over by $5.00", tone: "over" });
  });
  it("mentions usual spending only when it doesn't fit", () => {
    const activity = { ...quiet, expectedSpending: { 1: { purchasesLeft: 2, amount: 80 } } };
    expect(line(79, [], { activity }).note).toBe("Expected spending: about $80 more in December");
    expect(line(80, [], { activity }).note).toBeNull();
  });
});

describe("what a coming charge is called", () => {
  const type = (merchant: string, description = merchant) => chargeType({ purchases: [{ merchant, description }] } as RecurringCharge);
  it("names a type only when the merchant or the bank's text supports it", () => {
    expect(type("DigitalOcean", "DIGITALOCEAN.COM")).toBe("subscription");
    expect(type("Streamly", "STREAMLY SUBSCRIPTION")).toBe("subscription");
    expect(type("Springfield Water")).toBe("bill");
    expect(type("Hillside Church")).toBe("giving");
    expect(type("Example Bank", "ANNUAL FEE")).toBe("annual fee");
    expect(type("Eastside Karate")).toBe("payment");
  });
  it("says who, what, how much and when, and never that it's due", () => {
    const one = (name: string, kind: ComingUp["type"], date = "2027-01-01", varies = false): ComingUp => ({ chargeId: 1, categoryId: 1, name, type: kind, varies, cents: 3049, date });
    const words = (...charges: ComingUp[]) => comingUpWords(charges);
    expect(words(one("Nebula", "subscription"))).toBe("Nebula subscription: $30.49 expected Jan 1");
    expect(words(one("City Water", "bill", "2027-01-01", true))).toBe("City Water bill: about $30 expected Jan 1");
    expect(words(one("Costco membership", "subscription"))).toBe("Costco membership: $30.49 expected Jan 1");
    expect(words(one("A", "subscription"), one("B", "subscription", "2027-01-03"))).toBe("A and B subscriptions: $60.98 expected by Jan 3");
    expect(words(one("A", "bill"), one("A", "bill"))).toBe("2 A bills: $60.98 expected Jan 1");
    expect(words(one("A", "bill"), one("B", "payment"))).toBe("A bill and regular B payment: $60.98 expected Jan 1");
    expect(words(one("A", "bill"), one("B", "payment"), one("C", "bill"))).toBe("3 payments: $91.47 expected Jan 1");
  });
});

describe("which envelopes show", () => {
  const used = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, purchases: 10 - i, looks: 0 }));
  const all = [...used.map(({ id }) => envelope(id, 10)), envelope(9, 10), envelope(10, 0, { is_system: true }), envelope(11, 0, { is_archived: true })];
  const ids = (rows: Category[]) => rows.map(({ id }) => id);

  it("fills six with the most used, and never lists system or archived ones", () => {
    const { usual, others } = usualEnvelopes(all, { ...quiet, used: [...used, { id: 10, purchases: 99, looks: 0 }, { id: 11, purchases: 99, looks: 0 }] });
    expect(ids(usual)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ids(others)).toEqual([7, 8, 9]);
  });
  it("puts pins first, and keeps every pin even past six", () => {
    expect(ids(usualEnvelopes(all, { ...quiet, used, pinned: [9] }).usual)).toEqual([9, 1, 2, 3, 4, 5]);
    expect(ids(usualEnvelopes(all, { ...quiet, used, pinned: [1, 2, 3, 4, 5, 6, 7] }).usual)).toHaveLength(7);
  });
  it("counts opening an envelope as using it", () => {
    expect(ids(usualEnvelopes(all, { ...quiet, used: [...used, { id: 9, purchases: 0, looks: 11 }] }).usual)[0]).toBe(9);
  });
  it("keeps problems apart from bills that funding covers", () => {
    const at = (id: number, tone: "over" | "short" | "wait" | null, balance = 0) => ({ category: envelope(id, balance), note: null, problem: null, tone, comingCents: 0, month: null });
    const { fix, waiting } = worthALook([at(1, "wait"), at(2, "short"), at(3, "over", -5), at(4, null), at(5, "over", -50)]);
    expect(fix.map(({ category }) => category.id)).toEqual([5, 3, 2]);
    expect(waiting.map(({ category }) => category.id)).toEqual([1]);
  });
});

it("finds charges in the next two weeks and splits them like the last payment", () => {
  const charge = (key: string, nextDate: string | null, extra: Partial<RecurringCharge> = {}) =>
    ({ key, name: key, status: "active", nextDate, expectedCents: 10000, purchases: [{ id: 1, merchant: key, description: "" }, { id: 2, merchant: key, description: "" }], ...extra }) as RecurringCharge;
  const splits = [
    { transaction_id: 1, category_id: 9, amount: 100 },
    { transaction_id: 2, category_id: 1, amount: 75 },
    { transaction_id: 2, category_id: 2, amount: 25 },
  ];
  const found = comingUp([charge("7", "2027-01-11"), charge("8", "2027-01-12"), charge("9", "2026-12-27"), charge("10", null), charge("11", today, { status: "stopped" })], splits, today);
  expect(found.map(({ chargeId, categoryId, cents }) => [chargeId, categoryId, cents])).toEqual([[7, 1, 7500], [7, 2, 2500]]);
});

describe("balances that look behind", () => {
  const move = (date: string, total_amount: number, transaction_type: "income" | "expense", extra: Partial<ActivityTransaction> = {}): ActivityTransaction =>
    ({ date, total_amount, transaction_type, description: "Move", account_id: 1, credit_card_id: null, splits: [], ...extra });
  const missed = (rows: ActivityTransaction[]) => summarizeDashboardActivity(rows, today, { "account-1": "2026-12-01" }).missed["account-1"];

  it("adds up what moved at least three days after the balance changed", () => {
    expect(missed([move("2026-12-03", 50, "expense")])).toBeUndefined();
    expect(missed([move("2026-12-04", 50, "expense")])).toBe(-5000);
    expect(missed([move("2026-12-04", 50, "expense", { is_historical: true })])).toBeUndefined();
  });
  it("cancels out money that came in and went right back out", () => {
    expect(missed([move("2026-12-14", 436.8, "income"), move("2026-12-14", 436.8, "expense")])).toBe(0);
  });
});

describe("the status", () => {
  const account = { id: 1, name: "Checking", balance: 5, include_in_totals: true, updated_at: "2026-12-01T12:00:00Z" } as Account;
  const status = (extra: Partial<Parameters<typeof homeStatus>[0]> = {}, activity: Partial<DashboardActivity> = {}) =>
    homeStatus({
      accounts: [account], cards: [], categories: [envelope(1, 20)], available: 500, buffer: 0, today,
      funding: { month: "2026-12-01", categories: [{ categoryId: 1, fundedAmount: 100, remainingToFund: 0, targetAmount: 100 }] },
      activity: { ...quiet, ...activity }, ...extra,
    });
  const open = (result: ReturnType<typeof status>) => result.checks.filter(({ done }) => !done).map(({ key }) => key);

  it("is caught up without anyone marking it, whoever did the work", () => {
    expect(status()).toMatchObject({ next: null });
    expect(open(status())).toEqual([]);
  });
  it("asks for one thing at a time", () => {
    const result = status({ categories: [envelope(1, -20)] }, { waiting: 3, missed: { "account-1": -5000 } });
    expect(open(result)).toEqual(["purchases", "balances", "envelopes"]);
    expect(result.next).toMatchObject({ key: "purchases", title: "3 transactions to review" });
  });
  it("links straight to what needs attention, not to the whole page", () => {
    const links = (result: ReturnType<typeof status>) => Object.fromEntries(result.checks.map(({ key, href }) => [key, href]));
    expect(links(status({ categories: [envelope(1, -20)] }, { missed: { "account-1": -5000 } }))).toMatchObject({
      envelopes: "/new/budget?filter=negative", balances: "/new/accounts?only=account-1",
    });
  });
  it("puts funding a new month first, while there's money for it", () => {
    const january = { today: "2027-01-02", funding: { month: "2027-01-01", categories: [] } };
    expect(status(january, { waiting: 3 }).next).toMatchObject({ key: "month", title: "Fund January" });
    expect(status({ ...january, available: 0 }).next).toBeNull();
    expect(status({ ...january, available: -5 }).next).toBeNull();
    // The snapshot can still be last month's for a moment after midnight.
    expect(status({ ...january, funding: { month: "2026-12-01", categories: [] } }).next).toBeNull();
  });
  it("stops asking for the rest of a partly funded month after day five", () => {
    const partly = { month: "2027-01-01", categories: [{ categoryId: 1, fundedAmount: 40, remainingToFund: 60, targetAmount: 100 }] };
    const recent = { latestPurchase: "2027-01-04" };
    expect(status({ today: "2027-01-05", funding: partly }, recent).next).toMatchObject({ title: "Finish funding January" });
    expect(status({ today: "2027-01-06", funding: partly }, recent).next).toBeNull();
  });
  it("notices when nothing has been recorded for more than a week", () => {
    expect(open(status({}, { latestPurchase: "2026-12-21" }))).toEqual([]);
    expect(open(status({}, { latestPurchase: "2026-12-20" }))).toEqual(["purchases"]);
    expect(open(status({}, { latestPurchase: null }))).toEqual(["purchases"]);
  });
  it("ignores accounts left out of the totals", () => {
    expect(open(status({ accounts: [{ ...account, include_in_totals: false }] }, { missed: { "account-1": -5000 } }))).toEqual([]);
  });
  it("offers a paycheck only when everything else is done", () => {
    expect(status({}, { paycheckDate: "2026-12-24" }).next).toMatchObject({ key: "paycheck" });
    expect(status({}, { paycheckDate: "2026-12-24", waiting: 1 }).next).toMatchObject({ key: "purchases" });
    expect(status({ available: 0 }, { paycheckDate: "2026-12-24" }).next).toBeNull();
  });
});
