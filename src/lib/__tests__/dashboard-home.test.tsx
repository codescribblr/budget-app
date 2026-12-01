import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Cadence } from "../new-look";
import type { DashboardActivity } from "../dashboard-activity";
import { GuidedHome } from "@/components/new-look/home";

const budget = vi.hoisted(() => vi.fn());
const activity = vi.hoisted(() => vi.fn());
const progress = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => new URLSearchParams());
vi.mock("next/navigation", () => ({
  useSearchParams: () => query,
  usePathname: () => "/new",
  useRouter: () => ({}),
}));
vi.mock("@/components/new-look/budget-context", () => ({
  useBudget: budget,
  useCheckins: progress,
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
        { id: 1, name: "Checking", balance: 625, include_in_totals: true },
        { id: 2, name: "Excluded cash", balance: 5, include_in_totals: false },
      ],
      cards: [
        {
          id: 1,
          name: "Everyday card",
          current_balance: 50,
          available_credit: 450,
          include_in_totals: true,
        },
        {
          id: 2,
          name: "Excluded card",
          current_balance: 0,
          available_credit: 100,
          include_in_totals: false,
        },
      ],
    },
  };
}
const spending: DashboardActivity = {
  accountCounts: { "card-1": 3, "account-1": 1 },
  paycheckDate: null,
  expectedSpending: { 1: { purchasesLeft: 1, amount: 40 } },
};
const due = { ready: true, items: {}, completedAt: null };
beforeEach(() => {
  query.delete("checkin");
  query.delete("envelope");
  query.delete("tab");
  budget.mockReturnValue(fixture());
  activity.mockReturnValue({ data: spending, error: null });
  progress.mockReturnValue(due);
});

describe("new dashboard", () => {
  it("shows every included balance, available credit, and debt alongside the summaries", () => {
    const page = render();
    for (const text of [
      "Checking",
      "$625.00",
      "Everyday card",
      "$450.00 available",
      "$50.00 owed",
      "Your monthly plan",
      "Your net worth",
      "Gas",
    ]) {
      expect(page).toContain(text);
    }
    expect(page).not.toContain("Excluded");
    expect(page).toContain("Account balances");
    expect(page.indexOf("Everyday card")).toBeLessThan(page.indexOf("Checking"));
    expect(page).toContain("lucide-credit-card");
    expect(page).toContain("lucide-wallet");
  });
  it("opens dashboard envelope reviews in place and preserves the selected check-in", () => {
    query.set("checkin", "weekly");
    const context = fixture();
    context.data.categories.push({ id: 4, name: "Repairs", current_balance: -20, monthly_amount: 100 });
    budget.mockReturnValue(context);
    const page = render();
    expect(page).toContain('href="/new?checkin=weekly&amp;envelope=1&amp;tab=activity"');
    expect(page).toContain('href="/new?checkin=weekly&amp;envelope=4&amp;tab=adjust"');
    expect(page).toContain('href="/new/budget"');
  });

  it("keeps the full editor open when a refreshed balance clears the dashboard alert", () => {
    query.set("envelope", "1");
    query.set("tab", "adjust");
    const context = fixture();
    context.data.categories[0].current_balance = 200;
    budget.mockReturnValue(context);
    const page = render();
    expect(page).toContain("No envelopes need attention");
    expect(page).toContain('role="dialog"');
    for (const label of ["Activity", "Move money", "Set balance", "Save balance adjustment"]) {
      expect(page).toContain(label);
    }
  });

  it("offers monthly funding through day five, only while there is money and funding left", () => {
    expect(render()).toContain("Fund this month’s envelopes");
    const context = fixture();
    budget.mockReturnValue(context);
    context.today = "2026-12-06";
    expect(render()).not.toContain("/new/payday");
    context.today = "2026-12-01";
    context.data.funding.month = "2026-11-01";
    expect(render()).not.toContain("/new/payday");
    context.data.funding.month = "2026-12-01";
    context.data.funding.categories[0].fundedAmount = 300;
    expect(render()).not.toContain("/new/payday");
    context.data.funding.categories[0].fundedAmount = 0;
    context.data.summary.current_savings = 0;
    expect(render()).not.toContain("/new/payday");
  });
  it("offers one allocation action when both triggers apply, and requires positive Available to save for a paycheck", () => {
    const context = fixture();
    budget.mockReturnValue(context);
    expect(render()).not.toContain("Allocate this paycheck");
    activity.mockReturnValue({
      data: { ...spending, paycheckDate: "2026-12-03" },
    });
    const page = render();
    expect(page).toContain("Allocate this paycheck");
    expect(page.match(/href="\/new\/payday"/g)).toHaveLength(1);
    expect(page).toContain("$200.00 left to fund");
    context.today = "2026-12-06";
    expect(render()).toContain("Allocate this paycheck");
    context.canEdit = false;
    expect(render()).not.toContain("/new/payday");
    context.canEdit = true;
    for (const value of [0, -5]) {
      context.data.summary.current_savings = value;
      expect(render()).not.toContain("Allocate this paycheck");
    }
  });
  it.each([0, 1, 2])("shows the compact daily labels with %i completed steps", count => {
    query.set("checkin", "daily");
    const items = Object.fromEntries(["accounts", "budget"].slice(0, count).map(key => [key, "2026-12-05T09:00:00Z"]));
    progress.mockReturnValue({ ...due, items });
    const steps = render().match(/<ol class="nl-home-checkin-steps"[^>]*>(.*?)<\/ol>/)?.[1] ?? "";
    const visible = steps.replace(/<span class="sr-only">.*?<\/span>/g, "").replace(/<svg.*?<\/svg>/g, "✓").replace(/<[^>]*>/g, "");
    expect(visible).toBe((count >= 1 ? "✓" : "") + "Balances•" + (count === 2 ? "✓" : "") + "Envelopes");
  });

  it("moves past a completed daily check-in and resumes the next unfinished weekly step", () => {
    expect(render()).toContain('href="/new/accounts?checkin=daily"');
    const done = { ...due, completedAt: "2026-12-05T09:00:00Z" };
    progress.mockImplementation((cadence: Cadence) =>
      cadence === "daily"
        ? done
        : cadence === "weekly"
          ? { ...due, items: { imports: done.completedAt } }
          : due,
    );
    const page = render();

    expect(page).toContain('Imports<span class="sr-only">, completed');
    expect(page).toContain('Spending<span class="sr-only">, pending');
    expect(page).toContain('Envelopes<span class="sr-only">, pending');
    expect(page).not.toMatch(/Step \d+ of \d+/);
    expect(page).toContain("Continue check-in");
    expect(page).toContain('href="/new/reports?checkin=weekly"');
    query.set("checkin", "monthly");
    expect(render()).toContain('href="/new/reports?checkin=monthly"');
    progress.mockReturnValue({ ...done, items: { reports: done.completedAt, plan: done.completedAt } });
    const completedMonth = render();
    expect(completedMonth).toContain('Review<span class="sr-only">, completed');
    expect(completedMonth).toContain('Plan<span class="sr-only">, completed');
    expect(completedMonth).not.toMatch(/Start check-in|Continue check-in/);
  });
  it("keeps negative balances visible during loading and retry, and shows the empty state only after a successful read", () => {
    const context = fixture();
    context.data.categories.push({
      id: 2,
      name: "Overdrawn",
      monthly_amount: 50,
      current_balance: -12,
    });
    budget.mockReturnValue(context);
    activity.mockReturnValue({ data: null, error: null });
    expect(render()).toContain("Overdrawn");
    expect(render()).toContain("Loading spending patterns");
    activity.mockReturnValue({ data: spending, error: "offline" });
    expect(render()).toMatch(/past spending/);
    expect(render()).toContain("Try again");
    context.data.categories.pop();
    activity.mockReturnValue({
      data: { expectedSpending: {}, paycheckDate: null },
      error: null,
    });
    expect(render()).toContain("No envelopes need attention");
  });
});
