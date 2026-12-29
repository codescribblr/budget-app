import { beforeEach, expect, it, vi } from "vitest";
import { defaultSettings } from "../alerts";
import { findRecurringCharges } from "../find";
import { checkEveryBudget } from "../run";
import { samplePurchases } from "../sample";
import * as store from "../store";
import type { Message } from "../types";
import type { SharedMessage } from "@/lib/notifications/notification-service";

const today = "2026-12-27";
type Sent = { userId: string; title: string; budgetAccountId: number };
const [sent, together] = vi.hoisted(() => [[] as Sent[], [] as { alerts: Sent[]; shared: SharedMessage }[]]);
vi.mock("@/lib/notifications/notification-service", () => ({
  NotificationService: class {
    createNotification = async (data: Sent) => sent.push(data);
    createTogether = async (alerts: Sent[], shared: SharedMessage) => { together.push({ alerts, shared }); return alerts.map((_, n) => n); };
  },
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

const names: Record<number, string> = { 3: "Personal", 4: "Rentals" };
const enabled = (...ids: number[]) => db({ user_feature_flags: ids.map((account_id) => ({ account_id, budget: { name: names[account_id] ?? `Budget ${account_id}` } })) });

beforeEach(() => {
  sent.length = 0;
  together.length = 0;
  vi.mocked(store.chargesOf).mockResolvedValue(charges);
  vi.mocked(store.loadPeople).mockResolvedValue([person("sam"), person("kim")]);
  vi.mocked(store.claimMessage).mockImplementation(async (_db, _budget, _person, message: Message) => ({ ...message, id: 1 }));
});

it("sends each person only what the database says is new to them", async () => {
  vi.mocked(store.claimMessage).mockImplementation(async (_db, _budget, who, message) =>
    who === "kim" ? null : { ...message, id: 1, alerts: message.alerts.filter(({ name }) => name === "Netflix") });
  expect((await checkEveryBudget(enabled(3), today)).sent).toBe(1);
  expect(sent).toMatchObject([{ userId: "sam", title: "Netflix went up $2.00" }]);
});

it("never mentions a hidden one, and does nothing for a budget on the old system", async () => {
  named("Netflix").choice = "hide";
  await checkEveryBudget(enabled(3), today);
  named("Netflix").choice = null;
  expect(vi.mocked(store.claimMessage).mock.calls.at(-1)![3].alerts.map(({ name }) => name)).not.toContain("Netflix");
  sent.length = 0;
  vi.mocked(store.chargesOf).mockResolvedValue(null);
  expect((await checkEveryBudget(enabled(3), today)).sent).toBe(0);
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
    user_feature_flags: [1, 2, 3].map((account_id) => ({ account_id, budget: { name: `Budget ${account_id}` } })),
    recurring_charge_budgets: [{ budget_account_id: 1, checked_at: "2026-12-26" }, { budget_account_id: 2, checked_at: "2026-12-25" }],
  }), today);
  expect(order).toEqual([3, 2, 1]);
  // Two people, who each hear about both budgets at once.
  expect(result).toEqual({ checked: 2, sent: 2, failed: 1 });
  expect(together.map(({ alerts }) => alerts.map(({ budgetAccountId }) => budgetAccountId))).toEqual([[1, 3], [1, 3]]);
});

it("sends somebody with two budgets one email, with a section for each", async () => {
  // Kim can only open Personal.
  vi.mocked(store.loadPeople).mockImplementation(async (_db, budgetId) => (budgetId === 3 ? [person("sam"), person("kim")] : [person("sam")]));
  vi.mocked(store.claimMessage).mockImplementation(async (_db, budgetId, _person, message) => ({
    ...message, id: budgetId, weekOf: budgetId === 3 ? message.weekOf : null,
    alerts: message.alerts.filter(({ name, type }) => (budgetId === 3 ? type === "upcoming" : name === "Netflix")),
  }));
  expect(await checkEveryBudget(enabled(4, 3), today)).toEqual({ checked: 2, sent: 2, failed: 0 });
  expect(sent).toMatchObject([{ userId: "kim", budgetAccountId: 3 }]);
  const [{ alerts, shared }] = together;
  expect(alerts).toMatchObject([{ userId: "sam", budgetAccountId: 3 }, { userId: "sam", budgetAccountId: 4, title: "Netflix went up $2.00" }]);
  expect(shared.title).toBe("3 payments expected this week, about $1,559, and 1 price change");
  expect(shared.message).toBe("Personal: 3 payments expected this week, about $1,559\nRentals: Netflix went up $2.00");
  const [personal, rentals] = shared.html.split("Rentals</h3>");
  expect(personal).toContain("Maple Court Apartments");
  expect(personal).toContain("/new/subscriptions/alerts/3?budget=3");
  // The email's title doesn't say what this one is, so its section does.
  expect(rentals).toContain("Netflix went up $2.00.");
  expect(rentals).toContain("/new/subscriptions/alerts/4?budget=4");
  expect(rentals).not.toContain("budget=3");
});

it("still sends what one budget had to say when another fails, because it was already marked as said", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(store.loadPeople).mockResolvedValue([person("sam")]);
  vi.mocked(store.claimMessage).mockImplementation(async (_db, budgetId, _person, message) => {
    if (budgetId === 4) throw new Error("no");
    return { ...message, id: 1 };
  });
  expect((await checkEveryBudget(enabled(3, 4), today)).sent).toBe(1);
  expect(sent).toMatchObject([{ userId: "sam", budgetAccountId: 3 }]);
});
