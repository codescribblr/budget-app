import { describe, expect, it } from "vitest";
import type { ActivityTransaction } from "../dashboard-activity";
import { chargeChanges, homeInsights, monthlySpending, type ChargeChange } from "../home-insights";
import type { Change } from "../recurring-charges/view";
import type { Category } from "../types";

const DINING = 1, GROCERIES = 2, CLOTHING = 3, SYSTEM = 9;
const envelope = (id: number, name: string, monthly_amount: number, current_balance: number, extra: Partial<Category> = {}): Category =>
  ({ id, name, monthly_amount, current_balance, sort_order: id, is_system: false, created_at: "", updated_at: "", ...extra });
const buy = (date: string, total_amount: number, category_id: number | null = DINING, extra: Partial<ActivityTransaction> = {}): ActivityTransaction => ({
  date, total_amount, description: "Purchase", transaction_type: "expense", account_id: 1, credit_card_id: null,
  splits: category_id === null ? [] : [{ category_id, amount: total_amount, categories: { name: "x", is_system: category_id === SYSTEM } }], ...extra,
});
/** Four even purchases, from the first week into the last. */
const steady = (month: string, amount: number, id = DINING) => ["03", "10", "17", "25"].map((day) => buy(`${month}-${day}`, amount, id));
const before = (amount: number, id = DINING) => ["2026-09", "2026-10", "2026-11"].flatMap((month) => steady(month, amount, id));
const ask = (rows: ActivityTransaction[], categories: Category[], today = "2026-12-18", extra: Partial<Parameters<typeof homeInsights>[0]> = {}) =>
  homeInsights({ categories, spending: monthlySpending(rows, today), changes: [], coming: [], waiting: 0, today, canEdit: true, ...extra });
const kinds = (...args: Parameters<typeof ask>) => ask(...args).map(({ kind }) => kind);

describe("monthly spending", () => {
  it("counts each envelope through the same day of the month", () => {
    const [september, , , december] = monthlySpending([...before(50), ...steady("2026-12", 20)], "2026-12-17");
    expect(september.envelopes[DINING]).toEqual({ spent: 20000, byNow: 15000, purchases: 4 });
    // The 25th hasn't happened yet.
    expect(december.envelopes[DINING]).toEqual({ spent: 6000, byNow: 6000, purchases: 3 });
  });
  it("takes refunds off, but not pay or money in with no envelope", () => {
    const income = (category_id: number | null) => buy("2026-11-20", 30, category_id, { transaction_type: "income" });
    const november = monthlySpending([...before(50), income(DINING), income(SYSTEM), income(null)], "2026-12-18")[2];
    expect(november.envelopes[DINING].spent).toBe(17000);
    expect(november.total).toBe(17000);
  });
  it("leaves system envelopes out of the total and keeps spending with no envelope in it", () => {
    const november = monthlySpending([buy("2026-11-05", 40, SYSTEM), buy("2026-11-06", 15, null), buy("2026-11-07", 5)], "2026-12-18")[2];
    expect(november.total).toBe(2000);
  });
  it("only calls a month full when its purchases reach both ends, and never this month", () => {
    const full = (...days: string[]) => monthlySpending(days.map((day) => buy(`2026-11-${day}`, 5)), "2026-12-31")[2].full;
    expect(full("07", "24")).toBe(true);
    expect(full("08", "30")).toBe(false);
    expect(full("01", "23")).toBe(false);
    expect(monthlySpending(steady("2026-12", 5), "2026-12-31")[3].full).toBe(false);
  });
  it("counts one purchase once when two of its lines share an envelope", () => {
    const line = { category_id: DINING, amount: 10, categories: { name: "x" } };
    const november = monthlySpending([buy("2026-11-05", 20, null, { splits: [line, line] })], "2026-12-18")[2];
    expect(november.envelopes[DINING]).toEqual({ spent: 2000, byNow: 2000, purchases: 1 });
  });
});

describe("running high", () => {
  const dining = envelope(DINING, "Dining out", 1000, 88);
  const december = (amount: number) => [...before(50), ...steady("2026-12", amount)];

  it("compares with the same day of earlier months and says what's left", () => {
    // By the 18th it's usually $300 of the month's $400.
    const [high] = ask([...before(100), ...steady("2026-12", 130.01)], [dining]);
    expect(high).toMatchObject({
      kind: "high", title: "Dining out is running high", href: "/new/transactions?categoryId=1&startDate=2026-12-01&endDate=2026-12-18", key: "high:1:2026-12",
      detail: "$390.03 so far in December. By this day it’s usually about $300, and $88.00 is left.",
    });
    expect(ask(december(80), [dining])[0].detail).toBe("$240.00 so far in December. A usual whole month is about $200, and $88.00 is left.");
  });
  it("needs $50 and 30% more", () => {
    expect(kinds(december(66.66), [dining])).toEqual([]);
    expect(kinds(december(66.67), [dining])).toEqual(["high"]);
  });
  it("waits for the second week", () => {
    const early = [...before(50), buy("2026-12-01", 200), buy("2026-12-02", 200), buy("2026-12-03", 200)];
    expect(kinds(early, [dining], "2026-12-07")).not.toContain("high");
    expect(kinds(early, [dining], "2026-12-08")).toContain("high");
  });
  it("doesn't mistake a bill that came early for more spending", () => {
    const bills = ["2026-09", "2026-10", "2026-11"].flatMap((month) => [buy(`${month}-02`, 20), buy(`${month}-25`, 200)]);
    expect(kinds([...bills, buy("2026-12-02", 20), buy("2026-12-10", 200)], [dining])).toEqual([]);
    expect(kinds([...bills, buy("2026-12-02", 20), buy("2026-12-10", 270)], [dining])).toEqual(["high"]);
  });
  it("leaves out an envelope already below zero, a goal, and one meant to be spent in lumps", () => {
    for (const extra of [{ current_balance: -1 }, { is_goal: true }, { category_type: "accumulation" as const }, { is_archived: true }, { is_buffer: true }])
      expect(kinds(december(200), [{ ...dining, ...extra }])).toEqual([]);
  });
  it("says nothing without three full months, or about something rarely bought", () => {
    expect(kinds(december(200).filter(({ date }) => date > "2026-09-08"), [dining])).toEqual([]);
    expect(kinds([...before(50, GROCERIES), buy("2026-12-02", 900)], [dining])).toEqual([]);
  });
});

describe("last month", () => {
  const categories = [envelope(DINING, "Dining out", 1000, 20), envelope(GROCERIES, "Groceries", 1000, 20)];
  const months = (november: number) => [...before(100, GROCERIES), ...steady("2026-09", 50), ...steady("2026-10", 50), ...steady("2026-11", november)];

  it("says how much more, out of what, and what was behind it", () => {
    const [found] = ask(months(100), categories, "2026-12-10");
    expect(found).toMatchObject({
      kind: "recap", title: "You spent about $200 more in November", href: "/new/reports?dateRange=last-month",
      detail: "$800.00 in all. September and October averaged about $600. Dining out made up most of the difference.",
    });
  });
  it("stops after the 10th and ignores a small change", () => {
    expect(kinds(months(100), categories, "2026-12-11")).not.toContain("recap");
    expect(kinds(months(74.99), categories, "2026-12-10")).not.toContain("recap");
    expect(kinds(months(75), categories, "2026-12-10")).toContain("recap");
  });
  it("only says less when nothing is waiting for review", () => {
    expect(ask(months(10), categories, "2026-12-02").find(({ kind }) => kind === "recap")?.title).toBe("You spent about $160 less in November");
    expect(kinds(months(10), categories, "2026-12-02", { waiting: 1 })).not.toContain("recap");
    expect(kinds(months(100), categories, "2026-12-02", { waiting: 1 })).toContain("recap");
  });
});

describe("budgets that don't match", () => {
  it("speaks up when all three months went over, by enough to matter", () => {
    const groceries = envelope(GROCERIES, "Groceries", 500, 10);
    const [over] = ask(before(145, GROCERIES), [groceries]);
    expect(over).toMatchObject({
      kind: "over", title: "Groceries keeps going over its budget", action: "Adjust budget", href: "/new/budget?review=2",
      detail: "It went over $500.00 in September, October and November, by about $80 a month.",
    });
    expect(kinds(before(137, GROCERIES), [groceries])).toEqual([]);
    expect(kinds([...before(145, GROCERIES), buy("2026-10-20", 90, GROCERIES, { transaction_type: "income" })], [groceries])).toEqual([]);
  });
  it("points out money that has built up, unless something is coming up or still waiting", () => {
    const clothing = envelope(CLOTHING, "Clothing", 50, 340);
    const rows = [...before(100, GROCERIES), ...["2026-09", "2026-10", "2026-11"].map((month) => buy(`${month}-12`, 20, CLOTHING))];
    const all = [clothing, envelope(GROCERIES, "Groceries", 1000, 10)];
    expect(ask(rows, all)[0]).toMatchObject({
      kind: "builtUp", title: "Clothing has built up $340.00", action: "Move money", href: "/new?envelope=3&tab=transfer",
      detail: "It gets $50.00 a month, and you’ve used about $20 a month since September.",
    });
    const coming = [{ chargeId: 1, categoryId: CLOTHING, name: "Coat", type: "payment" as const, varies: false, cents: 100, date: "2026-12-20" }];
    expect(kinds(rows, all, "2026-12-18", { coming })).toEqual([]);
    expect(kinds(rows, all, "2026-12-18", { waiting: 2 })).toEqual([]);
    // Nothing spent for months can mean a bill that comes twice a year.
    expect(kinds(rows.filter((row) => row.splits[0].category_id !== CLOTHING), all)).toEqual([]);
  });
  it("sends someone who can only view to the envelope instead", () => {
    const [over] = ask(before(145, GROCERIES), [envelope(GROCERIES, "Groceries", 500, 10)], "2026-12-18", { canEdit: false });
    expect(over).toMatchObject({ action: "See envelope", href: "/new/budget/2" });
  });
});

describe("the list", () => {
  const change = (type: ChargeChange["type"], id: number): ChargeChange => ({ type, title: `Change ${id}`, detail: "", chargeId: id, purchaseId: 100 + id });

  it("keeps one order and gives each envelope one line", () => {
    const rows = [...before(145, GROCERIES), ...before(50), ...steady("2026-12", 200), ...steady("2026-12", 400, GROCERIES)];
    const categories = [envelope(DINING, "Dining out", 1000, 5), envelope(GROCERIES, "Groceries", 500, 10)];
    const found = ask(rows, categories, "2026-12-18", { changes: [change("new", 4), change("increased", 5)] });
    expect(found.map(({ key }) => key)).toEqual(["high:2:2026-12", "high:1:2026-12", "charge:105", "charge:104"]);
  });
  it("leads with one charge and puts the others after the budget", () => {
    const rows = before(145, GROCERIES);
    const found = ask(rows, [envelope(GROCERIES, "Groceries", 500, 10)], "2026-12-18", { changes: [change("new", 4), change("increased", 5), change("increased", 6)] });
    expect(found.map(({ key }) => key)).toEqual(["charge:105", "over:2:2026-12", "charge:106", "charge:104"]);
  });
  it("still shows subscription changes when there's no history to compare", () => {
    expect(ask([], [], "2026-12-18", { changes: [change("increased", 5)] })).toMatchObject([{ key: "charge:105", href: "/new/subscriptions/5" }]);
  });
  const went = (merchant: string, extra = {}) => ({
    charge: { key: "7", purchases: [{ id: 1 }, { id: 22, merchant, description: merchant.toUpperCase() }], ...extra }, type: "increased", title: `${merchant} went up $2.00`, detail: "",
  }) as unknown as Change;
  it("names the charge by its latest payment, so a second price rise is news again", () => {
    expect(chargeChanges([went("Netflix")])).toEqual([{ type: "increased", title: "Netflix went up $2.00", detail: "", chargeId: 7, purchaseId: 22 }]);
  });
  it("doesn't call a pricier dinner a price increase, unless they said it's a regular charge", () => {
    expect(chargeChanges([went("Noodle House")])).toEqual([]);
    expect(chargeChanges([went("Noodle House", { choice: "keep" })])).toHaveLength(1);
  });
});
