import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardActivity } from "../dashboard-activity";
import { GuidedHome } from "@/components/new-look/home";

const budget = vi.hoisted(() => vi.fn());
const activity = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => new URLSearchParams());
vi.mock("next/navigation", () => ({
  useSearchParams: () => query,
  usePathname: () => "/new",
  useRouter: () => ({}),
}));
vi.mock("@/components/new-look/budget-context", () => ({
  useBudget: budget,
  budgetRequest: vi.fn(),
  DataBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/new-look/use-budget-resource", () => ({
  useBudgetResource: activity,
}));
vi.mock("@/contexts/FeatureContext", () => ({
  useFeatures: () => ({ hasPremium: false, isFeatureEnabled: () => false }),
}));
vi.mock("@/components/new-look/home-net-worth", () => ({
  HomeNetWorth: () => <h2>Your net worth</h2>,
}));
// Render the portal contents inline so server-rendered tests can inspect the real editor.
vi.mock("@/components/ui/dialog", async (load) => ({
  ...await load<typeof import("@/components/ui/dialog")>(),
  DialogContent: ({ children }: { children: ReactNode }) => <div role="dialog">{children}</div>,
}));
const render = () => renderToStaticMarkup(<GuidedHome />);
function fixture() {
  return {
    today: "2026-12-05",
    canEdit: true,
    data: {
      identity: { activeAccountId: 12 },
      summary: {
        current_savings: 100,
        total_monthly_budget: 300,
        monthly_net_income: 500,
      },
      spending: {},
      categories: [
        { id: 1, name: "Gas", monthly_amount: 300, current_balance: 20 },
      ],
      funding: {
        month: "2026-12-01",
        categories: [{ categoryId: 1, fundedAmount: 100 }],
      },
      accounts: [
        { id: 1, name: "Checking", balance: 625, include_in_totals: true, updated_at: "2026-12-04T12:00:00Z" },
        { id: 2, name: "Excluded cash", balance: 5, include_in_totals: false, updated_at: "2026-12-04T12:00:00Z" },
      ],
      cards: [
        {
          id: 1,
          name: "Everyday card",
          current_balance: 50,
          available_credit: 450,
          include_in_totals: true,
          updated_at: "2026-12-04T12:00:00Z",
        },
        {
          id: 2,
          name: "Excluded card",
          current_balance: 0,
          available_credit: 100,
          include_in_totals: false,
          updated_at: "2026-12-04T12:00:00Z",
        },
      ],
    },
  };
}
const spending: DashboardActivity = {
  accountCounts: { "card-1": 3, "account-1": 1 },
  paycheckDate: null,
  expectedSpending: { 1: { purchasesLeft: 1, amount: 40 } },
  missed: {},
  latestPurchase: "2026-12-04",
  waiting: 0,
  used: [{ id: 1, purchases: 9, looks: 0 }],
  pinned: [],
  spending: [],
};
beforeEach(() => {
  query.delete("envelope");
  query.delete("tab");
  budget.mockReturnValue(fixture());
  activity.mockReturnValue({ data: spending, error: null });
});

describe("new dashboard", () => {
  it("shows the money picture: totals, included accounts, credit and debt, and net worth", () => {
    const page = render();
    for (const text of ["Available to save", "In your accounts", "Owed on cards", "In envelopes", "Checking", "$625.00", "Everyday card", "$450.00", "$50.00 owed", "Your net worth"])
      expect(page).toContain(text);
    expect(page).not.toContain("Excluded");
    expect(page.indexOf("Everyday card")).toBeLessThan(page.indexOf("Checking"));
  });
  it("folds away all but the six accounts used most", () => {
    const context = fixture();
    context.data.accounts = Array.from({ length: 9 }, (_, i) => ({ id: i + 1, name: `Account ${i + 1}`, balance: 1, include_in_totals: true, updated_at: "2026-12-04T12:00:00Z" }));
    context.data.cards = [];
    budget.mockReturnValue(context);
    expect(render()).toContain("3 more accounts");
    // Which six isn't known until the counts arrive, so none are shown and then swapped.
    activity.mockReturnValue({ data: null, error: null });
    expect(render()).toContain("Loading the accounts you use most");
    expect(render()).not.toContain("Account 1");
    activity.mockReturnValue({ data: null, error: "offline" });
    expect(render()).toContain("3 more accounts");
    context.data.accounts.length = 7;
    expect(render()).not.toContain("more accounts");
  });
  it("shows one line per envelope and opens it in place", () => {
    const context = fixture();
    context.data.categories.push({ id: 4, name: "Repairs", current_balance: -20, monthly_amount: 100 });
    budget.mockReturnValue(context);
    const page = render();
    expect(page).toContain("Expected spending: about $40 more in December");
    expect(page).toContain("Also worth a look");
    expect(page).toContain("Over by $20.00");
    expect(page).toContain('href="/new?envelope=1&amp;tab=activity"');
    expect(page).toContain('href="/new?envelope=4&amp;tab=adjust"');
  });
  it("marks pinned envelopes, and won't take a pin until it knows what's pinned", () => {
    activity.mockReturnValue({ data: { ...spending, pinned: [1] }, error: null });
    expect(render()).toMatch(/aria-pressed="true" aria-label="Pin Gas to home"/);
    const context = fixture();
    context.data.categories[0].current_balance = -5;
    budget.mockReturnValue(context);
    activity.mockReturnValue({ data: null, error: "offline" });
    expect(render()).toMatch(/aria-label="Pin Gas to home"[^>]* disabled=""/);
  });
  it("keeps the full editor open whatever the list shows", () => {
    query.set("envelope", "1");
    query.set("tab", "adjust");
    activity.mockReturnValue({ data: { ...spending, used: [] }, error: null });
    const page = render();
    expect(page).toContain("Envelopes you use will show up here");
    expect(page).toContain('role="dialog"');
    for (const label of ["Activity", "Move money", "Set balance", "Save balance adjustment"]) expect(page).toContain(label);
  });
  it("offers one thing to do, or says it's caught up", () => {
    expect(render()).toContain("Finish funding December");
    expect(render().match(/href="\/new\/payday"/g)).toHaveLength(1);
    const context = fixture();
    context.today = "2026-12-06";
    budget.mockReturnValue(context);
    expect(render()).toContain("You’re caught up");
    activity.mockReturnValue({ data: { ...spending, waiting: 11 }, error: null });
    expect(render()).toContain("11 transactions to review");
    expect(render()).toContain("This doesn’t include 11 transactions waiting for review.");
  });
  it("shows a viewer where things stand without buttons they can't use", () => {
    const context = fixture();
    context.canEdit = false;
    budget.mockReturnValue(context);
    const page = render();
    expect(page).toContain("Finish funding December");
    expect(page).not.toContain('href="/new/payday"');
  });
  it("never says it's caught up while loading or after a failed read", () => {
    const context = fixture();
    context.data.categories[0].current_balance = -12;
    budget.mockReturnValue(context);
    activity.mockReturnValue({ data: null, error: null });
    expect(render()).toContain("Checking whether you’re caught up");
    expect(render()).not.toContain("You’re caught up");
    activity.mockReturnValue({ data: null, error: "offline" });
    const page = render();
    expect(page).not.toContain("You’re caught up");
    expect(page).toContain("Try again");
    // An overage comes from the budget itself, so it still shows.
    expect(page).toContain("Over by $12.00");
  });
});
