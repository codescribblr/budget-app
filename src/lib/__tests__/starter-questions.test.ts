import { describe, expect, it } from "vitest";
import { starterQuestions } from "../ai/starter-questions";
import { monthlySpending } from "../home-insights";
import type { Category, CreditCard } from "../types";

const today = "2026-12-18";
const envelope = (id: number, name: string, current_balance: number): Category =>
  ({ id, name, monthly_amount: 500, current_balance, sort_order: id, is_system: false, created_at: "", updated_at: "" });
const ask = (extra: Partial<Parameters<typeof starterQuestions>[0]> = {}) =>
  starterQuestions({ categories: [envelope(1, "Groceries", 10)], cards: [], available: 0, activity: null, reviewing: false, today, ...extra });
const titles = (...args: Parameters<typeof ask>) => ask(...args).map(({ title }) => title);

/** Groceries goes over its $500 in September, October and November. */
const activity = {
  waiting: 0,
  spending: monthlySpending(
    ["2026-09", "2026-10", "2026-11"].flatMap((month) => ["03", "10", "17", "25"].map((day) => ({
      date: `${month}-${day}`, description: "", total_amount: 150, transaction_type: "expense", account_id: 1, credit_card_id: null,
      splits: [{ category_id: 1, amount: 150, categories: { name: "Groceries" } }],
    }))),
    today,
  ),
};

describe("starter questions", () => {
  it("asks about the top observation first, in this person's numbers", () => {
    const [first] = ask({ activity });
    expect(first).toMatchObject({ icon: "spending", title: "Should I change my Groceries budget?", detail: "Groceries keeps going over its budget" });
    expect(first.prompt).toContain("$500.00 budget in each of the last three months, by about $100 a month");
  });
  it("then what the budget points to, one at a time", () => {
    const cards = [{ name: "Blue card", carried_debt_balance: 900 }, { name: "Paid card", carried_debt_balance: 0 }, { name: "Not reviewed", carried_debt_balance: null }] as CreditCard[];
    const over = [envelope(1, "Groceries", -5), envelope(2, "Gas", -45)];
    expect(titles({ categories: over, cards })).toEqual(["How should I cover Gas?", "Set up a weekly review", "Explore my spending"]);
    expect(ask({ cards })[0]).toMatchObject({ title: "Plan my card payoff", detail: "$900.00 carried over" });
    expect(ask({ cards })[0].prompt).not.toMatch(/Paid card|Not reviewed/);
    expect(titles({ available: 800, today: "2026-12-10" })[0]).toBe("Plan December with me");
    expect(titles({ available: 800, today: "2026-12-11" })[0]).toBe("Set up a weekly review");
  });
  it("stops offering a weekly review to someone who has one, and always has something to ask", () => {
    expect(titles()).toEqual(["Set up a weekly review", "Explore my spending", "Map my cash flow"]);
    expect(titles({ reviewing: true })).toEqual(["Explore my spending", "Map my cash flow"]);
  });
});
