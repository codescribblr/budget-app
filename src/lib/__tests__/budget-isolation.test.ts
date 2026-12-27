import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_TOOLS, callTool } from "../agents/server";
import { API_SCOPE_PRESETS } from "../external-api/scopes";
import { processRecurringNotifications } from "../recurring-transactions/recurring-notification-check";
import { formatDateISO } from "../recurring-transactions/utils/dates";

// API keys, agents and background jobs use the server's database client, which
// skips the rules that keep customers apart. Only the filters on each query do.
// These tests run the real code against a stand-in and read what it asks for.
const BUDGET = 101;
const OWN = `eq.${BUDGET}`;
const context = vi.hoisted(() => ({
  apiKeyId: "key", budgetAccountId: 101, createdBy: "11111111-1111-4111-8111-111111111111", permissions: [] as unknown[],
}));
context.permissions = API_SCOPE_PRESETS.find((preset) => preset.id === "full_access")!.permissions;

type Sent = { method: string; table: string; params: URLSearchParams };
const db = vi.hoisted(() => ({ sent: [] as Sent[], rows: {} as Record<string, object[]> }));
const ROW = {
  id: 1, name: "Row", date: "2026-03-04", snapshot_date: "2026-03-04", month: "2026-03-01", frequency: "monthly",
  goal_type: "envelope", status: "active", target_amount: 10, current_balance: 5, total_amount: 10, description: "Shop",
};

vi.mock("@/lib/supabase/server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const answer = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname.startsWith("/auth/")) return Response.json({ id: context.createdBy });
    const table = url.pathname.split("/").pop()!;
    const method = init.method ?? "GET";
    db.sent.push({ method, table, params: url.searchParams });
    const rows = db.rows[table] ?? [ROW];
    const headers = { "content-range": `0-0/${rows.length}` };
    if (method === "HEAD") return new Response(null, { headers });
    if (!new Headers(init.headers).get("accept")?.includes("pgrst.object")) return Response.json(rows, { headers });
    return rows.length ? Response.json(rows[0]) : Response.json({ code: "PGRST116", message: "No rows" }, { status: 406 });
  };
  const client = () => createClient("https://db.test", "server-key", { global: { fetch: answer as typeof fetch } });
  return { createServiceRoleClient: client, createClient: async () => client() };
});
vi.mock("@/lib/external-api/auth", () => ({ authenticateApiKeyRequest: async () => context, logApiKeyUsage: async () => {} }));
vi.mock("@/lib/external-api/rate-limiter", async (original) => ({
  ...(await original<object>()),
  checkExternalApiRateLimit: async () => {},
}));
vi.mock("@/lib/notifications/helpers", async (original) => ({
  ...(await original<object>()),
  createRecurringTransactionNotification: async () => {},
}));

beforeEach(() => {
  db.sent = [];
  db.rows = { plaid_pilots: [], plaid_items: [], duplicate_group_reviews: [] };
});

const API = fileURLToPath(new URL("../../app/api/v1", import.meta.url));
const addresses = readdirSync(API, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("/route.ts")).map((file) => file.slice(0, -"/route.ts".length));
async function call(path: string, method: string, body?: object): Promise<Response> {
  const { [method]: handler } = await import(/* @vite-ignore */ `${API}/${path}/route.ts`);
  const request = new NextRequest(`https://jarback.test/api/v1/${path}?q=shop`, { method, body: body && JSON.stringify(body) });
  return handler?.(request, { params: Promise.resolve({ id: "1" }) });
}

/** The linked records in a select, each with the path its filter has to use. */
function links(select: string, parent = ""): { path: string; table: string }[] {
  const found = [];
  let [depth, start] = [0, 0];
  for (let i = 0; i <= select.length; i++) {
    if (select[i] === "(") depth++;
    if (select[i] === ")") depth--;
    if (i < select.length && (select[i] !== "," || depth)) continue;
    const match = select.slice(start, i).match(/^(?:(\w+):)?(\w+)(?:!\w+)*\((.*)\)$/);
    if (match) {
      const path = parent + (match[1] ?? match[2]);
      found.push({ path, table: match[2] }, ...links(match[3], `${path}.`));
    }
    start = i + 1;
  }
  return found;
}

const BUDGET_RECORDS = new Set(["accounts", "categories", "credit_cards", "goals", "loans", "merchant_groups", "non_cash_assets", "tags"]);
/** Not kept per budget, or loaded by the ids of rows that already passed. */
const NOT_BY_BUDGET = new Set(["notification_types", "user_notification_preferences", "transaction_splits"]);
/** Here `account_id` is the bank account, so it says nothing about the budget. */
const BANK_ROWS = ["transactions", "recurring_transactions"];

function isHeldToBudget({ table, params }: Sent) {
  const joined = BANK_ROWS.filter((parent) => params.get("select")?.includes(`${parent}!inner(`));
  const columns = ["budget_account_id", ...joined.map((parent) => `${parent}.budget_account_id`)];
  if (!BANK_ROWS.includes(table)) columns.push("account_id");
  if (table === "budget_accounts") columns.push("id");
  return columns.some((column) => params.get(column) === OWN);
}

/** Checks everything sent so far, and returns the linked records it asked for. */
function expectOwnBudgetOnly() {
  return new Set(db.sent.flatMap((sent) => {
    if (!NOT_BY_BUDGET.has(sent.table)) expect(isHeldToBudget(sent), `${sent.table}: ${sent.params}`).toBe(true);
    return links(sent.params.get("select") ?? "").filter((link) => BUDGET_RECORDS.has(link.table)).map(({ path }) => {
      expect(sent.params.get(`${path}.account_id`), `${path} on ${sent.table}: ${sent.params}`).toBe(OWN);
      return `${sent.table}: ${path}`;
    });
  }));
}

describe("one budget never reaches another's records", () => {
  it("in anything an API key reads", async () => {
    for (const address of addresses) await call(address, "GET");
    expect(expectOwnBudgetOnly()).toEqual(new Set([
      "category_monthly_funding: categories",
      "transactions: merchant_groups",
      "transactions: accounts",
      "transactions: credit_cards",
      "transactions: transaction_tags.tags",
      "transactions: splits.category",
      "transaction_splits: categories",
    ]));
  });

  it("in anything an agent reads", async () => {
    for (const tool of AGENT_TOOLS) {
      const result = await callTool(tool, {}, { context, ipAddress: null, userAgent: null } as never);
      expect(result.isError, tool.name).toBeUndefined();
    }
    expect(expectOwnBudgetOnly()).toEqual(new Set([
      "transactions: merchant_groups",
      "recurring_transactions: categories",
      "recurring_transactions: accounts",
      "recurring_transactions: credit_cards",
      "goals: linked_account",
      "goals: linked_category",
      "goals: linked_credit_card",
      "goals: linked_loan",
      "goals: funding_category",
      "goals: linked_non_cash_asset",
    ]));
  });

  it("when a bill alert looks up the balance it will be paid from", async () => {
    const due = formatDateISO(new Date(Date.now() + 2 * 86_400_000));
    const bill = { ...ROW, budget_account_id: BUDGET, account_id: 5, credit_card_id: 6, transaction_type: "expense", expected_amount: 50 };
    db.rows = {
      recurring_transactions: [{ ...bill, reminder_enabled: true, reminder_days_before: 2, next_expected_date: due }],
      user_notification_preferences: [], notifications: [], accounts: [],
    };
    await processRecurringNotifications();
    const looked = db.sent.filter(({ table }) => table === "accounts" || table === "credit_cards");
    expect(looked.map(({ table, params }) => [table, params.get("account_id")])).toEqual([["accounts", OWN], ["credit_cards", OWN]]);
  });

  const imported = { ids: [1], transactionsWithSplits: [{ id: "queued-1", account_id: 5, splits: [{ categoryId: 5, amount: 1 }] }] };
  it.each([
    ["POST", "goals", { name: "Goal", goal_type: "envelope", target_amount: 1, linked_account_id: 5 }],
    ["PATCH", "goals/[id]", { funding_category_id: 5 }],
    ["POST", "recurring-transactions", { merchant_name: "Bill", account_id: 5 }],
    ["PATCH", "transactions/[id]", { merchant_group_id: 5 }],
    ["POST", "merchants/category-rules", { category_id: 5 }],
    ["PATCH", "imports/queue/[id]", { suggested_category_id: 5 }],
    ["POST", "imports/queue/approve-batch", imported],
    ["POST", "imports/queue/[id]/approve", imported],
  ])("when an API key sends %s %s with a link", async (method, path, body) => {
    db.rows = { accounts: [], categories: [], merchant_groups: [] };
    expect((await call(path, method, body)).status).toBe(400);
    expect(db.sent.filter((sent) => sent.method !== "GET")).toEqual([]);
  });

  it("and links to its own records still save", async () => {
    expect((await call("transactions/[id]", "PATCH", { merchant_group_id: 1, account_id: 1 })).status).toBe(200);
    expect((await call("goals", "POST", { name: "Goal", goal_type: "envelope", target_amount: 1, linked_account_id: 1 })).status).toBe(201);
    expect(db.sent.filter((sent) => sent.method !== "GET").map((sent) => sent.table)).toEqual(["transactions", "goals"]);
  });

  it("when an API key deletes a transaction or reorders envelopes", async () => {
    await call("transactions/[id]", "DELETE");
    await call("categories/reorder", "PATCH", { categoryOrders: [{ id: 5, sort_order: 1 }] });
    expect(db.sent.map(({ method, table }) => `${method} ${table}`)).toEqual(["DELETE transactions", "PATCH categories"]);
    expectOwnBudgetOnly();
  });
});
