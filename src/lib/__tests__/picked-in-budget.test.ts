import { beforeEach, describe, expect, it, vi } from "vitest";

// Budget 1 is open. Account 5, card 6 and asset 7 are in it. Account 50, card 60 and asset 70 moved to budget 2 while a page was open.
const mocks = vi.hoisted(() => ({ saved: [] as unknown[] }));
const rows: Record<string, { id: number; account_id: number }[]> = vi.hoisted(() => ({
  accounts: [{ id: 5, account_id: 1 }, { id: 50, account_id: 2 }], credit_cards: [{ id: 6, account_id: 1 }, { id: 60, account_id: 2 }], non_cash_assets: [{ id: 7, account_id: 1 }, { id: 70, account_id: 2 }],
}));
const save = vi.hoisted(() => async (...values: unknown[]) => { mocks.saved.push(values); return { id: 1 }; });
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: async () => 1, userHasAccountWriteAccess: async () => true }));
vi.mock("@/lib/subscription-utils", () => ({ requirePremiumSubscription: async () => {}, PremiumRequiredError: class extends Error {} }));
vi.mock("@/lib/processing-tasks-server", () => ({ persistCompletedTasks: async () => {} }));
vi.mock("@/lib/automatic-imports/queue-manager", () => ({ getOrCreateManualImportSetup: async () => 9, queueTransactions: async (options: object) => { await save(options); return 1; } }));
vi.mock("@/lib/supabase-queries", () => ({
  createLoan: save, updateLoan: save, createIncomeStream: save, updateIncomeStream: save,
  getAuthenticatedUser: async () => ({
    user: { id: "me" },
    supabase: {
      from: (table: string) => {
        let found: { id: number; account_id: number }[] = rows[table] ?? [{ id: 1, account_id: 1 }];
        const write = (values: unknown) => { mocks.saved.push(values); return query; };
        const query = {
          select: () => query, neq: () => query, insert: write, update: write,
          eq: (column: string, value: unknown) => { if (rows[table]) found = found.filter((row) => row[column as "id"] === value); return query; },
          in: (column: string, values: unknown[]) => { if (rows[table]) found = found.filter((row) => values.includes(row[column as "id"])); return query; },
          single: async () => ({ data: found[0], error: null }), maybeSingle: async () => ({ data: found[0] ?? null, error: null }),
          then: (done: (answer: unknown) => unknown) => Promise.resolve({ data: found, error: null }).then(done),
        };
        return query;
      },
    },
  }),
}));

const at = { params: Promise.resolve({ id: "1" }) };
type Route = (request: never, context: never) => Promise<Response>;
/** Each way to file something under what somebody picked, from the page that was still open. */
const ways: [string, () => Promise<unknown>, string, (id: { account: number; card: number; asset: number }) => object[]][] = [
  ["an emailed statement address", () => import("@/app/api/automatic-imports/setups/route"), "POST", ({ account, card }) => [{ source_type: "mx", target_account_id: account }, { source_type: "mx", target_credit_card_id: card }]],
  ["a change to that address", () => import("@/app/api/automatic-imports/setups/[id]/route"), "PUT", ({ account, card }) => [{ target_account_id: account, target_credit_card_id: null }, { target_credit_card_id: card }]],
  ["several waiting transactions", () => import("@/app/api/automatic-imports/queue/bulk-update/route"), "POST", ({ account, card }) => [{ transactionIds: [1], updates: { accountId: account } }, { transactionIds: [1], updates: { creditCardId: card } }]],
  ["a waiting file", () => import("@/app/api/automatic-imports/queue/update-batch/route"), "PUT", ({ account, card }) => [{ batchId: "a", targetAccountId: account }, { batchId: "a", targetAccountId: null, targetCreditCardId: card }]],
  ["one waiting transaction", () => import("@/app/api/automatic-imports/queue/update-transaction/route"), "PUT", ({ account, card }) => [{ queuedImportId: 1, target_account_id: account }, { queuedImportId: 1, target_credit_card_id: card }]],
  ["an uploaded file", () => import("@/app/api/import/queue-manual/route"), "POST", ({ account, card }) => [
    { transactions: [{}], fileName: "a.csv", targetAccountId: account }, { transactions: [{}], fileName: "a.csv", targetCreditCardId: card },
    { transactions: [{ account_id: 5 }, { account_id: account }], fileName: "a.csv" }, { transactions: [{ credit_card_id: card }], fileName: "a.csv" },
  ]],
  ["a loan", () => import("@/app/api/loans/route"), "POST", ({ asset }) => [{ name: "Mortgage", balance: 1, linked_non_cash_asset_id: asset }]],
  ["a change to a loan", () => import("@/app/api/loans/[id]/route"), "PATCH", ({ asset }) => [{ linked_non_cash_asset_id: asset }]],
  ["income", () => import("@/app/api/income-streams/route"), "POST", ({ asset }) => [{ name: "Rent", annual_income: 1, linked_non_cash_asset_id: asset }]],
  ["a change to income", () => import("@/app/api/income-streams/[id]/route"), "PATCH", ({ asset }) => [{ linked_non_cash_asset_id: asset }]],
];

beforeEach(() => { mocks.saved.length = 0; vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("something that moved to another budget while a page was open", () => {
  it.each(ways)("can't be picked for %s", async (_what, route, method, bodies) => {
    const call = (await route() as Record<string, Route>)[method];
    const send = (body: object) => call(new Request("http://localhost/api", { method, body: JSON.stringify(body) }) as never, at as never);
    for (const body of bodies({ account: 50, card: 60, asset: 70 })) {
      const response = await send(body);
      expect([response.status, (await response.json()).error]).toEqual([409, expect.stringMatching(/^That (account|card|asset) isn’t in this budget anymore\. Reload the page and pick again\.$/)]);
    }
    expect(mocks.saved).toEqual([]);
    for (const body of bodies({ account: 5, card: 6, asset: 7 })) expect((await send(body)).ok).toBe(true);
    expect(mocks.saved).toHaveLength(bodies({ account: 5, card: 6, asset: 7 }).length);
  });
});
