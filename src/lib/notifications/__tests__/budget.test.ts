import { beforeEach, describe, expect, it, vi } from "vitest";
import { alertLink } from "../../notification-utils";
import { alertTitle } from "../budget";

const db = vi.hoisted(() => ({ owned: [] as { id: number; name: string }[], shared: [] as { id: number; name: string }[], fails: false }));
vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: () => ({ from: (table: string) => {
  const answer = db.fails ? { data: null, error: new Error("down") } : { data: table === "budget_accounts" ? db.owned : db.shared.map((budget) => ({ budget })), error: null };
  const query = { select: () => query, eq: () => query, is: () => query, then: (done: (value: unknown) => unknown) => Promise.resolve(answer).then(done) };
  return query;
} }) }));

const low = { user_id: "someone", title: "Low balance", budget_account_id: 2 as number | null };
beforeEach(() => Object.assign(db, { owned: [{ id: 1, name: "Personal" }, { id: 2, name: "Rentals" }], shared: [], fails: false }));

describe("an alert's title", () => {
  it("says which budget it's about, for somebody with more than one", async () => expect(await alertTitle(low)).toBe("Rentals: Low balance"));
  it("counts a budget somebody shared", async () => {
    db.owned = [{ id: 1, name: "Personal" }]; db.shared = [{ id: 2, name: "Club" }];
    expect(await alertTitle(low)).toBe("Club: Low balance");
  });
  it("stays as it is with one budget, even when they own it and are a member", async () => {
    db.owned = db.shared = [{ id: 2, name: "Rentals" }];
    expect(await alertTitle(low)).toBe("Low balance");
  });
  it("never names a budget they can't open", async () => expect(await alertTitle({ ...low, budget_account_id: 9 })).toBe("Low balance"));
  it("stays as it is when it isn't about a budget, or the names can't be read", async () => {
    expect(await alertTitle({ ...low, budget_account_id: null })).toBe("Low balance");
    db.fails = true;
    expect(await alertTitle(low)).toBe("Low balance");
  });
});

it.each([
  ["/new/accounts", 2, "/new/accounts?budget=2"],
  ["https://app.test/new/budget/4?month=1", 2, "https://app.test/new/budget/4?month=1&budget=2"],
  ["/new/accounts", null, "/new/accounts"],
  [null, 2, undefined],
])("an alert about %s in budget %s opens %s", (action_url, budget_account_id, expected) => expect(alertLink({ action_url, budget_account_id })).toBe(expected));
