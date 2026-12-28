import { beforeEach, expect, it, vi } from "vitest";
import { defaultSettings } from "../alerts";
import { findRecurringCharges } from "../find";
import { checkBudget, checkEveryBudget } from "../run";
import { samplePurchases } from "../sample";
import * as store from "../store";
import type { Message } from "../types";

const today = "2026-12-27";
const sent = vi.hoisted(() => [] as { userId: string; title: string }[]);
vi.mock("@/lib/notifications/notification-service", () => ({
  NotificationService: class { createNotification = async (data: { userId: string; title: string }) => sent.push(data); },
}));
vi.mock("../store", async (original) => ({
  ...(await original<object>()), chargesOf: vi.fn(), startedOn: async () => "2026-01-01", loadPeople: vi.fn(), claimMessage: vi.fn(),
}));

const charges = findRecurringCharges({ purchases: samplePurchases(today), today }).map((charge) => ({ ...charge, choice: null as "hide" | null }));
const named = (name: string) => charges.find((charge) => charge.name === name)!;
const person = (id: string) => ({ id, settings: defaultSettings, own: new Map(), lastRoundup: null });
const db = (rows: Record<string, object[]> = {}) => {
  const query = (table: string): object => new Proxy({ then: (done: (result: object) => void) => done({ data: rows[table] ?? [], error: null }) } as object, {
    get: (target, name) => (name in target ? Reflect.get(target, name) : () => query(table)),
  });
  return { from: query } as never;
};

beforeEach(() => {
  sent.length = 0;
  vi.mocked(store.chargesOf).mockResolvedValue(charges);
  vi.mocked(store.loadPeople).mockResolvedValue([person("sam"), person("kim")]);
  vi.mocked(store.claimMessage).mockImplementation(async (_db, _budget, _person, message: Message) => ({ ...message, id: 1 }));
});

it("sends each person only what the database says is new to them", async () => {
  vi.mocked(store.claimMessage).mockImplementation(async (_db, _budget, who, message) =>
    who === "kim" ? null : { ...message, id: 1, alerts: message.alerts.filter(({ name }) => name === "Netflix") });
  expect(await checkBudget(db(), 3, today)).toBe(1);
  expect(sent).toMatchObject([{ userId: "sam", title: "Netflix went up $2.00" }]);
});

it("never mentions a hidden one, and does nothing for a budget on the old system", async () => {
  named("Netflix").choice = "hide";
  await checkBudget(db(), 3, today);
  named("Netflix").choice = null;
  expect(vi.mocked(store.claimMessage).mock.calls.at(-1)![3].alerts.map(({ name }) => name)).not.toContain("Netflix");
  sent.length = 0;
  vi.mocked(store.chargesOf).mockResolvedValue(null);
  expect(await checkBudget(db(), 3, today)).toBe(0);
  expect(sent).toEqual([]);
});

it("starts with the budget that waited longest, and one that fails doesn't stop the rest", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const order: number[] = [];
  vi.mocked(store.chargesOf).mockImplementation(async (_db, budgetId) => {
    order.push(budgetId);
    if (budgetId === 2) throw new Error("no");
    return charges;
  });
  const result = await checkEveryBudget(db({
    user_feature_flags: [{ account_id: 1 }, { account_id: 2 }, { account_id: 3 }],
    recurring_charge_budgets: [{ budget_account_id: 1, checked_at: "2026-12-26" }, { budget_account_id: 2, checked_at: "2026-12-25" }],
  }), today);
  expect(order).toEqual([3, 2, 1]);
  expect(result).toEqual({ checked: 2, sent: 4, failed: 1 });
});
