import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomeGoals } from "@/components/new-look/home-goals";
import { HomeInsights } from "@/components/new-look/home-insights";
import type { DashboardActivity } from "../dashboard-activity";
import { monthlySpending } from "../home-insights";
import type { GoalWithDetails } from "../types";

const budget = vi.hoisted(() => vi.fn());
const resource = vi.hoisted(() => vi.fn());
const features = vi.hoisted(() => vi.fn());
vi.mock("@/components/new-look/budget-context", () => ({ useBudget: budget }));
vi.mock("@/components/new-look/use-budget-resource", () => ({ useBudgetResource: resource }));
vi.mock("@/contexts/FeatureContext", () => ({ useFeatures: features }));

const today = "2026-12-18";
const store = new Map<string, string>();
const context = (canEdit = true) => ({
  today, canEdit,
  data: { identity: { activeAccountId: 12 }, categories: [{ id: 1, name: "Groceries", monthly_amount: 500, current_balance: 40, is_system: false }] },
});
/** Groceries goes over its $500 in all three full months. */
const spending = monthlySpending(
  ["2026-09", "2026-10", "2026-11"].flatMap((month) => ["03", "10", "17", "25"].map((day) => ({
    date: `${month}-${day}`, description: "", total_amount: 150, transaction_type: "expense", account_id: 1, credit_card_id: null,
    splits: [{ category_id: 1, amount: 150, categories: { name: "Groceries" } }],
  }))),
  today,
);
const activity = { spending, waiting: 0 } as unknown as DashboardActivity;

beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
  budget.mockReturnValue(context());
  features.mockReturnValue({ loading: false, error: null, hasPremium: true, isFeatureEnabled: () => true });
});

describe("what stands out", () => {
  const card = (props: Partial<Parameters<typeof HomeInsights>[0]> = {}) =>
    renderToStaticMarkup(<HomeInsights activity={activity} error={null} retry={() => {}} charges={null} loading={false} {...props} />);
  it("says it with a link to the place to act, and a way to put it away", () => {
    const page = card();
    expect(page).toContain("Groceries keeps going over its budget");
    expect(page).toContain('href="/new/budget?review=1"');
    expect(page).toContain('aria-label="Hide: Groceries keeps going over its budget"');
  });
  it("sends someone who can only view to the envelope, not the editor", () => {
    budget.mockReturnValue(context(false));
    expect(card()).toContain('href="/new/budget/1"');
    expect(card()).not.toContain("review=1");
  });
  it("keeps what was hidden away, and the card with it", () => {
    store.set("nl-home-hidden:12", JSON.stringify(["over:1:2026-12"]));
    expect(card()).toBe("");
    // Unreadable storage shows everything again instead of breaking Home.
    store.set("nl-home-hidden:12", "{oops");
    expect(card()).toContain("Groceries");
  });
  it("waits for the charges, so the list doesn't change under a finger", () => {
    expect(card({ loading: true })).toContain("Comparing your spending");
    expect(card({ activity: null })).toContain("Comparing your spending");
    expect(card({ activity: null })).not.toContain("Groceries");
  });
  it("doesn't flash a loading card at someone it was empty for, but does say when it failed", () => {
    store.set("nl-home-insights-empty:12", "1");
    expect(card({ activity: null })).toBe("");
    expect(card({ activity: null, error: "offline" })).toContain("Try again");
  });
  it("isn't there at all without anything to say", () => {
    expect(card({ activity: { ...activity, spending: monthlySpending([], today) } })).toBe("");
  });
});

describe("goals on Home", () => {
  const card = () => renderToStaticMarkup(<HomeGoals />);
  const goal = { id: 4, name: "Trip", goal_type: "envelope", status: "active", target_amount: 3000, current_balance: 1200, remaining_amount: 1800, progress_percentage: 40, monthly_contribution: 200, required_monthly_contribution: 360, target_date: "2027-05-01" } as GoalWithDetails;
  it("shows progress and what it needs, and opens that goal", () => {
    resource.mockReturnValue({ data: [goal], error: null });
    const page = card();
    expect(page).toContain('href="/new/goals?goal=4"');
    expect(page).toContain("Needs $360.00 a month to make May 1, 2027. The plan is $200.00.");
    expect(page).toContain('aria-label="Trip progress" aria-valuenow="40"');
  });
  it("loads, fails and stays away on its own", () => {
    resource.mockReturnValue({ data: null, error: null });
    expect(card()).toContain("Loading your goals");
    resource.mockReturnValue({ data: null, error: "offline" });
    expect(card()).toContain("Your goals couldn’t load.");
    resource.mockReturnValue({ data: [], error: null });
    expect(card()).toBe("");
  });
  it("needs Premium and Goals turned on", () => {
    resource.mockReturnValue({ data: [goal], error: null });
    features.mockReturnValue({ loading: false, error: null, hasPremium: false, isFeatureEnabled: () => true });
    expect(card()).toBe("");
    features.mockReturnValue({ loading: false, error: null, hasPremium: true, isFeatureEnabled: (name: string) => name !== "goals" });
    expect(card()).toBe("");
  });
});
