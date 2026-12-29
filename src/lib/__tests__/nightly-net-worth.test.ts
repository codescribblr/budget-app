import { expect, it, vi } from "vitest";
import { computeNetWorthBreakdown } from "../net-worth";

// Made-up budget. One card was overpaid, so the bank owes them 50.
const rows: Record<string, object[]> = vi.hoisted(() => ({
  budget_accounts: [{ id: 1 }],
  accounts: [{ balance: 1000, include_in_totals: true }, { balance: 400, include_in_totals: false }],
  credit_cards: [{ current_balance: -50, credit_limit: 500, available_credit: 550 }, { current_balance: null, credit_limit: 500, available_credit: 300 }],
  loans: [{ balance: 100, include_in_net_worth: true }],
  non_cash_assets: [{ current_value: 2000 }],
}));
const saved = vi.hoisted(() => [] as Record<string, number>[]);
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => {
      const query = {
        select: () => query, eq: () => query, is: () => query,
        upsert: async (row: Record<string, number>) => { saved.push(row); return { error: null }; },
        then: (done: (r: object) => unknown) => Promise.resolve({ data: rows[table], error: null }).then(done),
      };
      return query;
    },
  }),
}));

it("saves the same net worth the page shows", async () => {
  const { handleNetWorthSnapshot } = await import("../scheduled-jobs/job-handlers");
  expect(await handleNetWorthSnapshot()).toMatchObject({ success: true });
  const page = computeNetWorthBreakdown(rows.accounts as never, rows.credit_cards as never, rows.loans as never, rows.non_cash_assets as never);
  expect(page.netWorth).toBe(2700);
  expect(saved).toEqual([expect.objectContaining({ budget_account_id: 1, net_worth: page.netWorth, total_credit_cards: page.totalCreditCards })]);
});
