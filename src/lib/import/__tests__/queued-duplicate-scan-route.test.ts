import { expect, it, vi } from "vitest";
import { GET } from "../../../app/api/import/duplicate-review/route";

const db = vi.hoisted(() => ({
  range: vi.fn(),
  loadLedger: vi.fn(),
}));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: async () => 27 }));
vi.mock("@/lib/api-helpers", () => ({ checkWriteAccess: vi.fn() }));
vi.mock("@/lib/duplicate-review-data", () => ({ loadDuplicateEntries: db.loadLedger }));
vi.mock("@/lib/supabase-queries", () => ({
  getAuthenticatedUser: async () => {
    const query = {
      select: () => query, eq: () => query, in: () => query, order: () => query,
      range: db.range,
    };
    return { supabase: { from: () => query } };
  },
}));

it("finds a match on a later page when an entire page contains exact duplicates", async () => {
  db.range.mockResolvedValueOnce({
    data: Array.from({ length: 1000 }, () => ({ original_data: { isDuplicate: true } })),
  }).mockResolvedValueOnce({
    data: [{
      id: 1001, revision: "queued", target_account_id: 8, target_credit_card_id: null,
      transaction_date: "2026-11-30", transaction_type: "expense", amount: 14,
      description: "Harbor Books", merchant: "Harbor Books", hash: "statement",
    }],
  });
  db.loadLedger.mockResolvedValue([{
    id: 2, revision: "posted", account_id: 8, credit_card_id: null, account: "Checking",
    date: "2026-11-25", transaction_type: "expense", total_amount: 14,
    description: "Pending Harbor Books", imports: [], tags: [], sources: [], envelopes: [],
  }]);

  const response = await GET(new Request("http://localhost/api/import/duplicate-review?batchId=sample&budgetId=27"));
  expect(response.status).toBe(200);
  expect(db.range.mock.calls).toEqual([[0, 999], [1000, 1999]]);
  expect(await response.json()).toMatchObject({
    "queued-1001": { revision: "queued", matches: [{ strength: "Strong match", entry: { id: 2 } }] },
  });
});
