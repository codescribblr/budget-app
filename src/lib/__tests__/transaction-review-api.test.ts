import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mock = vi.hoisted(() => ({ auth: vi.fn(), account: vi.fn() }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: mock.auth }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: mock.account }));
import { GET } from "@/app/api/transactions/review/route";

function database(failSecondPage = false) {
  const queries: any[] = [];
  const from = vi.fn((table: string) => {
    const q: any = { table, fields: "" };
    for (const method of [
      "eq",
      "gte",
      "lte",
      "ilike",
      "in",
      "or",
      "is",
      "order",
    ])
      q[method] = vi.fn(() => q);
    q.select = vi.fn((fields: string) => {
      q.fields = fields;
      return q;
    });
    q.range = vi.fn(async (start: number) => {
      if (q.fields.startsWith("*"))
        return {
          data: [
            {
              id: 1,
              revision: "00000000-0000-4000-8000-000000000001",
              date: "2026-10-01",
              description: "Bank detail",
              total_amount: "40",
              transaction_type: "expense",
              splits: [
                {
                  id: 1,
                  category_id: 5,
                  amount: "10",
                  categories: { name: "Food" },
                },
              ],
              merchant_groups: { display_name: "Shop" },
              accounts: { name: "Checking" },
            },
          ],
          count: 1001,
          error: null,
        };
      if (start && failSecondPage)
        return { data: null, error: new Error("Database unavailable") };
      return {
        data: Array.from({ length: start ? 1 : 1000 }, (_, i) => ({
          id: start + i,
          total_amount: 40,
          transaction_type: "expense",
          splits: [
            { id: 1, category_id: 5, amount: 10 },
            { id: 2, category_id: 6, amount: 30 },
          ],
          transaction_tags: [{ split_id: 2, tags: { id: 7 } }],
        })),
        error: null,
      };
    });
    queries.push(q);
    return q;
  });
  return { from, queries };
}
beforeEach(() => {
  vi.clearAllMocks();
  mock.account.mockResolvedValue(42);
});
describe("transaction review endpoint", () => {
  it("pages every matching amount and hydrates the visible records", async () => {
    const db = database();
    mock.auth.mockResolvedValue({ supabase: db });
    const response = await GET(
      new NextRequest(
        "http://localhost/api/transactions/review?categoryId=5&pageSize=25&page=2",
      ),
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.summary).toEqual({
      count: 1001,
      expenses: 10010,
      income: 0,
    });
    expect(data.totalPages).toBe(41);
    expect(data.transactions[0]).toMatchObject({
      revision: "00000000-0000-4000-8000-000000000001",
      merchant_name: "Shop",
      account_name: "Checking",
      total_amount: 40,
      splits: [{ category_name: "Food", amount: 10 }],
    });
    expect(db.queries[0].range).toHaveBeenCalledWith(25, 49);
    expect(
      db.queries.some((q) =>
        q.range.mock.calls.some((c: number[]) => c[0] === 1000),
      ),
    ).toBe(true);
    for (const q of db.queries) {
      expect(q.eq).toHaveBeenCalledWith("budget_account_id", 42);
      expect(q.in).toHaveBeenCalledWith("category_filter.category_id", [5]);
    }
  });
  it("counts only the tagged part of a split transaction", async () => {
    mock.auth.mockResolvedValue({ supabase: database() });
    const response = await GET(
      new NextRequest("http://localhost/api/transactions/review?tags=7"),
    );
    expect((await response.json()).summary).toEqual({
      count: 1001,
      expenses: 30030,
      income: 0,
    });
  });
  it("bounds concurrent reads and includes rows added after the count", async () => {
    let rowCount = 5001;
    let active = 0, peak = 0;
    const from = () => {
      let list = false;
      const q = {
        select: (fields: string) => { list = fields.startsWith("*"); return q; },
        eq: () => q,
        order: () => q,
        range: async (start: number) => {
          if (list) return { data: [], count: 5000, error: null };
          peak = Math.max(peak, ++active);
          await Promise.resolve();
          active--;
          return {
            data: Array.from({ length: Math.min(1000, rowCount - start) }, (_, i) => ({
              id: start + i, total_amount: 1, transaction_type: "expense",
            })),
            error: null,
          };
        },
      };
      return q;
    };
    mock.auth.mockResolvedValue({ supabase: { from } });
    const read = async () => (await GET(new NextRequest("http://localhost/api/transactions/review"))).json();
    expect(await read()).toMatchObject({ total: 5001, summary: { count: 5001, expenses: 5001 } });
    expect(peak).toBe(3);
    rowCount = 1002;
    expect(await read()).toMatchObject({ total: 1002, summary: { count: 1002, expenses: 1002 } });
  });
  it("fails the whole response when a later summary page fails", async () => {
    const db = database(true);
    mock.auth.mockResolvedValue({ supabase: db });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      (await GET(new NextRequest("http://localhost/api/transactions/review")))
        .status,
    ).toBe(500);
    spy.mockRestore();
  });
  it("rejects invalid paging before querying and requires authentication", async () => {
    expect(
      (
        await GET(
          new NextRequest(
            "http://localhost/api/transactions/review?pageSize=100000",
          ),
        )
      ).status,
    ).toBe(400);
    expect(mock.auth).not.toHaveBeenCalled();
    mock.auth.mockRejectedValue(new Error("Unauthorized"));
    expect(
      (await GET(new NextRequest("http://localhost/api/transactions/review")))
        .status,
    ).toBe(401);
  });
  it("sorts every match by the merchant it shows, not one page of them", async () => {
    const global = (display_name: string, status = "active") => ({ display_name, status });
    const rows = [
      // What somebody chose, then the shared name, then the budget's own, then the bank's.
      { id: 1, date: "2026-10-01", description: "ZZZ 1", merchant_override: global("Blue Door") },
      { id: 2, date: "2026-10-02", description: "AAA 2", merchant_groups: { display_name: "aaa", global_merchants: global("Zebra Gas") } },
      { id: 3, date: "2026-10-03", description: "AAA 3", merchant_groups: { display_name: "corner shop", global_merchants: global("Aardvark", "draft") } },
      { id: 4, date: "2026-10-04", description: "ACORN NURSERY" },
      { id: 5, date: "2026-10-05", description: "ZZZ 5", merchant_override: global("blue door") },
    ].map((row) => ({ total_amount: 1, transaction_type: "expense", splits: [], ...row }));
    const asked: number[][] = [];
    const from = () => {
      let fields = "", ids: number[] | null = null;
      const answer = () => ({ data: rows.filter((r) => !ids || ids.includes(r.id)), count: rows.length, error: null });
      const q: any = new Proxy({}, {
        get: (_, method: string) =>
          method === "then"
            ? (done: (value: unknown) => void) => done(answer())
            : (...args: any[]) => {
                if (method === "select") fields = args[0];
                if (method === "in" && args[0] === "id" && fields.startsWith("*")) asked.push((ids = args[1]));
                return q;
              },
      });
      return q;
    };
    mock.auth.mockResolvedValue({ supabase: { from } });
    const page = async (n: number) =>
      (await (await GET(new NextRequest(`http://localhost/api/transactions/review?sort=merchant&pageSize=25&page=${n}`))).json());
    const first = await page(1);
    expect(first.transactions.map((t: { id: number }) => t.id)).toEqual([4, 5, 1, 3, 2]);
    expect(first.summary.count).toBe(5);
    expect(asked[0]).toEqual([4, 5, 1, 3, 2]);
    expect((await page(2)).transactions).toEqual([]);
  });
});
