import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import CategorySuggestionPanel from "@/components/import/CategorySuggestionPanel";
import { categoryContext, categoryFingerprint } from "../categorization-server";
import { AI_PROMPT_VERSION, HISTORY_VERSION } from "../categorization";

vi.mock("@/lib/db/merchant-groups", () => ({
  resolveMerchantGroupIdsForImport: async (descriptions: string[]) =>
    descriptions.map(() => 12),
}));

const categories = [
  { id: 1, name: "Internet" },
  { id: 2, name: "Rental Utilities" },
  { id: 3, name: "Old bills", is_archived: true },
];
const bill = {
  account_id: 99, // Budget, not the paying account
  target_account_id: 7,
  target_credit_card_id: null,
  transaction_type: "expense",
  transaction_date: new Date().toISOString().slice(0, 10),
  merchant: "Spectrum",
  description: "SPECTRUM BILL",
  amount: 60,
};
function database() {
  const tables: Record<string, unknown[]> = {
    merchant_groups: [{
      id: 12,
      global_merchants: { id: 42, status: "active", display_name: "Spectrum" },
    }],
    categories,
    category_review_preferences: [],
  };
  const observations = [
    { account_id: 7, credit_card_id: null, categoryId: 2 },
    { account_id: 8, credit_card_id: null, categoryId: 1 },
    { account_id: 8, credit_card_id: null, categoryId: 1 },
    { account_id: null, credit_card_id: 7, categoryId: 1 },
    { account_id: 9, credit_card_id: null, categoryId: 3 },
  ].map(({ categoryId, ...target }, i) => ({
    ...target,
    id: i + 1,
    description: bill.description,
    date: bill.transaction_date,
    transaction_type: "expense",
    amount: bill.amount,
    confirmed: true,
    splits: [{ categoryId, categoryName: categories[categoryId - 1].name, amount: bill.amount }],
  }));
  return {
    from: (name: string) => ({
      data: tables[name],
      select() { return this; },
      eq(column: string, budget: number) {
        expect([column, budget]).toEqual(["account_id", 99]);
        return this;
      },
      in() { return this; },
    }),
    rpc: vi.fn().mockResolvedValue({ data: { 42: observations } }),
  } as unknown as SupabaseClient;
}

it("shows the right Spectrum suggestion for each account, card and fallback in one batch", async () => {
  const db = database();
  const rows = [
    bill,
    { ...bill, target_account_id: 8 },
    { ...bill, target_account_id: null, target_credit_card_id: 7 },
    { ...bill, target_account_id: 9 },
    { ...bill, target_account_id: null },
  ];
  const { suggestions } = await categoryContext(db, 99, rows);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith("category_history_for_imports", {
    p_budget_id: 99,
    p_targets: rows.map((row) => ({
      merchant_id: 42,
      transaction_type: "expense",
      account_id: row.target_account_id,
      credit_card_id: row.target_credit_card_id,
    })),
  });
  expect(suggestions.map((s) => s.categoryId)).toEqual([2, 1, 1, 1, 1]);
  expect(suggestions.map((s) => s.history.scope)).toEqual([
    "account", "account", "account", "budget", "budget",
  ]);
  expect(suggestions.map((s) => s.history.confirmedCount)).toEqual([1, 2, 1, 5, 5]);
  expect(suggestions[0].history.recent[0]).not.toHaveProperty("account_id");
  const panels = suggestions.map((suggestion) =>
    renderToStaticMarkup(<CategorySuggestionPanel suggestion={suggestion} onChoose={() => {}} />),
  );
  expect(panels[0]).toContain("Rental Utilities");
  expect(panels[0]).toContain("this account");
  expect(panels[0]).not.toContain("Internet");
  expect(panels[2]).toContain("Internet");
  expect(panels[2]).toContain("this card");
  expect(panels[2]).not.toContain("Rental Utilities");
});

it("keeps a current AI opinion but drops a stale budget-only one on refresh", async () => {
  const prior = {
    fingerprint: categoryFingerprint(bill, 42),
    historyVersion: HISTORY_VERSION,
    history: { scope: "account" },
    ai: {
      state: "complete",
      promptVersion: AI_PROMPT_VERSION,
      candidate: { categoryId: 1, categoryName: "Internet" },
    },
  };
  const { suggestions } = await categoryContext(database(), 99, [
    { ...bill, category_suggestion: { ...prior, historyVersion: "confirmed-history-v1" } },
    { ...bill, category_suggestion: { ...prior, history: { scope: "budget" } } },
    { ...bill, category_suggestion: prior },
  ]);
  expect(suggestions.map((s) => s.categoryId)).toEqual([2, 2, null]);
  expect(suggestions.map((s) => s.ai)).toEqual([undefined, undefined, prior.ai]);
});
