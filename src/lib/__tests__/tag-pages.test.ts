import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getDays } from "../../app/api/new/tags/transactions/route";
import { GET, POST } from "../../app/api/new/tags/route";

const BUDGET = 101;
const WHO = "11111111-1111-4111-8111-111111111111";
type Row = Record<string, unknown>;
type Sent = { method: string; table: string; params: URLSearchParams; rows: Row[] };
const db = vi.hoisted(() => ({ sent: [] as Sent[], answer: (() => undefined) as (sent: Sent) => Row[] | Response | undefined }));
const access = vi.hoisted(() => ({ budget: 101 as number | null, write: true }));

vi.mock("@/lib/supabase/server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const answer = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname.startsWith("/auth/")) return Response.json({ id: WHO });
    const sent: Sent = { method: init.method ?? "GET", table: url.pathname.split("/").pop()!, params: url.searchParams, rows: init.body ? [JSON.parse(String(init.body))].flat() : [] };
    db.sent.push(sent);
    const ids = url.searchParams.get("id")?.match(/^(?:in\.\((.*)\)|eq\.(.*))$/)?.slice(1).find(Boolean)?.split(",");
    const rows = db.answer(sent) ?? (sent.method === "GET" && !ids ? [] : (ids ?? ["1"]).map((id) => ({ id: Number(id) })));
    if (rows instanceof Response) return rows;
    return Response.json(new Headers(init.headers).get("accept")?.includes("pgrst.object") ? rows[0] : rows, { headers: { "content-range": `0-0/${rows.length}` } });
  };
  const client = () => createClient("https://db.test", "key", { global: { fetch: answer as typeof fetch } });
  return { createServiceRoleClient: client, createClient: async () => client() };
});
vi.mock("@/lib/supabase-queries", async () => {
  const { createClient } = await import("@/lib/supabase/server");
  return { getAuthenticatedUser: async () => ({ supabase: await createClient(), user: { id: WHO } }) };
});
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: async () => access.budget, userHasAccountWriteAccess: async () => access.write }));

const save = async (change: unknown, budgetId = BUDGET) => {
  const response = await POST(new NextRequest("https://jarback.test/api/new/tags", { method: "POST", body: JSON.stringify({ budgetId, change }) }));
  return { status: response.status, body: await response.json() };
};
const writes = () => db.sent.filter(({ method }) => method !== "GET" && method !== "HEAD");
const wrote = () => writes().map(({ method, table }) => `${method} ${table}`);
const tag = { name: "Beach trip", color: "#2b9467", description: null };
const edit = { do: "edit", id: 1, version: "2026-06-01T00:00:00+00:00", ...tag };

beforeEach(() => {
  Object.assign(db, { sent: [], answer: () => undefined });
  Object.assign(access, { budget: BUDGET, write: true });
});

describe("reading tags", () => {
  it("gives each transaction its store name, and each split its own tags", async () => {
    db.answer = ({ table }) => table === "transactions" ? [{
      id: 5, date: "2026-06-12", description: "SQ *BLUE", transaction_type: null, total_amount: "20.00",
      merchant_groups: { display_name: "Blue Bottle", global_merchants: null }, merchant_override: null,
      transaction_splits: [{ id: 2, category_id: 8, amount: "5.00" }, { id: 1, category_id: 7, amount: "15.00" }],
      transaction_tags: [{ split_id: 1, tag_id: 3 }, { split_id: null, tag_id: 4 }],
    }] : [];
    const body = await (await GET(new NextRequest(`https://jarback.test/api/new/tags?budgetId=${BUDGET}`))).json();
    expect(body.transactions).toEqual([{
      id: 5, date: "2026-06-12", name: "Blue Bottle", description: "SQ *BLUE", transaction_type: "expense", total_amount: 20, tags: [{ id: 4 }],
      splits: [{ category_id: 7, amount: 15, tags: [{ id: 3 }] }, { category_id: 8, amount: 5, tags: [] }],
    }]);
  });
  it("refuses a page that was left open on another budget", async () => {
    access.budget = 102;
    expect((await GET(new NextRequest(`https://jarback.test/api/new/tags?budgetId=${BUDGET}`))).status).toBe(409);
    expect(await save({ do: "delete", id: 1 })).toMatchObject({ status: 409, body: { code: "BUDGET_CHANGED" } });
    expect(db.sent).toEqual([]);
  });
  it("reads up to 400 days at a time", async () => {
    const days = (from: string, to: string) => getDays(new NextRequest(`https://jarback.test/api/new/tags/transactions?budgetId=${BUDGET}&from=${from}&to=${to}`));
    expect((await days("2026-01-01", "2026-12-31")).status).toBe(200);
    for (const [from, to] of [["2024-01-01", "2026-01-01"], ["2026-02-01", "2026-01-01"], ["2026-02-31", "2026-03-01"]]) expect((await days(from, to)).status).toBe(400);
  });
});

describe("saving tags", () => {
  it("keeps the capitals somebody typed", async () => {
    expect(await save({ do: "create", ...tag, name: "  Beach trip " })).toMatchObject({ status: 200, body: { made: 1 } });
    expect(writes()[0]).toMatchObject({ method: "POST", table: "tags", rows: [{ name: "Beach trip", account_id: BUDGET, user_id: WHO }] });
  });
  it("lets a viewer change nothing", async () => {
    access.write = false;
    for (const change of [{ do: "create", ...tag }, edit, { do: "delete", id: 1 }, { do: "merge", from: 1, into: 2 }, { do: "pause", id: 1, paused: true }]) expect((await save(change)).status).toBe(403);
    expect(db.sent).toEqual([]);
  });
  it("says so when the name is taken or missing", async () => {
    db.answer = ({ method }) => method === "GET" ? undefined : Response.json({ code: "23505", message: "duplicate key" }, { status: 409 });
    expect(await save({ do: "create", ...tag })).toMatchObject({ status: 409, body: { error: "You already have a tag called “Beach trip”." } });
    expect(await save({ do: "create", ...tag, name: " " })).toMatchObject({ status: 400, body: { error: "Give the tag a name." } });
  });
  it("won't save over a newer change, and says when it's gone", async () => {
    db.answer = ({ method }) => method === "PATCH" ? [] : undefined;
    expect(await save(edit)).toMatchObject({ status: 409, body: { error: expect.stringContaining("changed somewhere else") } });
    expect(writes()[0].params.get("updated_at")).toBe(`eq.${edit.version}`);
    db.answer = () => [];
    expect((await save(edit)).status).toBe(404);
  });
  it("hides what went wrong in the database", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.answer = () => Response.json({ code: "XX000", message: "relation secret" }, { status: 500 });
    expect(await save(edit)).toMatchObject({ status: 500, body: { error: "That didn’t save. Please try again." } });
  });
  it("makes a rule, and tags the past transactions chosen with it", async () => {
    db.answer = ({ table, method, rows }) => table === "transactions" && method === "GET" && !rows.length ? [{ id: 5 }, { id: 6 }] : undefined;
    vi.spyOn(console, "error").mockImplementation(() => {});
    await save({ do: "rule", id: null, version: null, tag: 1, type: "merchant", value: " Blue ", transactions: [5, 6, 6] });
    expect(wrote()).toEqual(["POST tag_rules", "POST transaction_tags"]);
    expect(writes()[0].rows).toEqual([{ user_id: WHO, account_id: BUDGET, tag_id: 1, rule_type: "merchant", rule_value: "Blue" }]);
    expect(writes()[1].rows).toEqual([{ transaction_id: 5, tag_id: 1 }, { transaction_id: 6, tag_id: 1 }]);
  });
});

describe("merging and deleting", () => {
  const review = { state: "reviewed", merchant: "Shop", patch: { total_amount: 9, tag_ids: [1, 2], splits: [{ category_id: 7, amount: 5, tag_ids: [1] }, { category_id: 8, amount: 4 }] } };
  /** One transaction waiting in an import with the old tag, until something replaces it. */
  const waitingImport = (sent: Sent) => {
    if (sent.table !== "queued_imports") return undefined;
    const done = db.sent.find(({ method, table }) => method === "PATCH" && table === "queued_imports");
    return [{ id: 9, revision: "r1", tag_ids: [1, 2], category_review: review, ...done?.rows[0] }];
  };

  it("moves purchases, rules and waiting imports over, and deletes the old tag last", async () => {
    db.answer = (sent) => sent.table === "transaction_tags" && sent.method === "GET" && sent.params.get("tag_id") === "in.(1)"
      ? [{ transaction_id: 5, split_id: null }, { transaction_id: 6, split_id: 60 }]
      : sent.table === "transaction_tags" && sent.method === "GET" ? [{ transaction_id: 6 }] : waitingImport(sent);
    expect((await save({ do: "merge", from: 1, into: 2 })).status).toBe(200);
    expect(wrote()).toEqual(["POST transaction_tags", "DELETE transaction_tags", "PATCH tag_rules", "PATCH queued_imports", "DELETE tags"]);
    const [links, covered, rules, queued, deleted] = writes();
    expect(links.rows).toEqual([{ transaction_id: 5, split_id: null, tag_id: 2 }, { transaction_id: 6, split_id: 60, tag_id: 2 }]);
    // Both are tagged as a whole now, so the tag on a split adds nothing.
    expect([covered.params.get("tag_id"), covered.params.get("split_id"), covered.params.get("transaction_id")]).toEqual(["eq.2", "not.is.null", "in.(5,6)"]);
    expect([rules.rows[0].tag_id, rules.params.get("tag_id"), rules.params.get("account_id")]).toEqual([2, "in.(1)", `eq.${BUDGET}`]);
    expect(queued.rows[0]).toEqual({ tag_ids: [2], category_review: { ...review, patch: { ...review.patch, tag_ids: [2], splits: [{ ...review.patch.splits[0], tag_ids: [2] }, review.patch.splits[1]] } } });
    expect([queued.params.get("revision"), queued.params.get("account_id")]).toEqual(["eq.r1", `eq.${BUDGET}`]);
    expect(deleted.params.get("id")).toBe("in.(1)");
  });
  it("keeps the old tag when somebody keeps saving the import it's in", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.answer = (sent) => sent.table === "queued_imports" ? [{ id: 9, revision: "r1", tag_ids: [1], category_review: null }] : sent.table === "transaction_tags" && sent.method === "GET" ? [] : undefined;
    expect((await save({ do: "merge", from: 1, into: 2 })).status).toBe(500);
    expect(wrote()).not.toContain("DELETE tags");
  });
  it("takes a deleted tag out of a waiting import, which would be refused with it", async () => {
    db.answer = waitingImport;
    expect((await save({ do: "delete", id: 1 })).status).toBe(200);
    expect(wrote()).toEqual(["PATCH queued_imports", "DELETE tags"]);
    expect(writes()[0].rows[0]).toMatchObject({ tag_ids: [2], category_review: { patch: { tag_ids: [2], splits: [{ tag_ids: [] }, {}] } } });
  });
  it("won't merge a tag into itself, or one from another budget", async () => {
    expect((await save({ do: "merge", from: 1, into: 1 })).status).toBe(400);
    db.answer = ({ table }) => table === "tags" ? [{ id: 1 }] : undefined;
    expect((await save({ do: "merge", from: 1, into: 2 })).status).toBe(404);
    expect(writes()).toEqual([]);
  });
});
