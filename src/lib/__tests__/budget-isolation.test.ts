import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_TOOLS, callTool } from "../agents/server";
import * as merchants from "../db/merchant-groups";
import * as tagRules from "../db/tag-rules";
import * as tags from "../db/tags";
import { runWithExternalApiContext } from "../external-api/operation-context";
import { API_SCOPE_PRESETS } from "../external-api/scopes";
import type { ExternalApiContext } from "../external-api/types";
import * as categoryRules from "../merchant-category-rules";
import * as store from "../recurring-charges/store";
import { checkEveryBudget } from "../recurring-charges/run";
import { processRecurringNotifications } from "../recurring-transactions/recurring-notification-check";
import { formatDateISO } from "../recurring-transactions/utils/dates";
import { createServiceRoleClient } from "../supabase/server";

// API keys, agents and background jobs use the server's database client, which
// skips the rules that keep customers apart. Only the filters on each query do.
// These tests run the real code against a stand-in and read what it asks for.
const BUDGET = 101;
const OWN = `eq.${BUDGET}`;
const context = vi.hoisted(() => ({
  apiKeyId: "key", keyName: "Key", budgetAccountId: 101, createdBy: "11111111-1111-4111-8111-111111111111", permissions: [] as ExternalApiContext["permissions"],
}));
context.permissions = API_SCOPE_PRESETS.find((preset) => preset.id === "full_access")!.permissions;

type Sent = { method: string; table: string; params: URLSearchParams; rows: Record<string, unknown>[] };
type Rows = object[] | ((params: URLSearchParams) => object[]);
const db = vi.hoisted(() => ({ sent: [] as Sent[], rows: {} as Record<string, Rows>, taken: [] as string[], after: [] as Promise<unknown>[] }));
const ROW = {
  id: 1, name: "Row", date: "2026-03-04", snapshot_date: "2026-03-04", month: "2026-03-01", frequency: "monthly",
  goal_type: "envelope", status: "active", transaction_date: "2026-03-04", merchant: "Shop", amount: 10, target_amount: 10, current_balance: 5, total_amount: 10, description: "Shop", merchant_group_id: 1,
};

vi.mock("@/lib/supabase/server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const answer = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname.startsWith("/auth/")) return Response.json({ id: context.createdBy });
    const table = url.pathname.split("/").pop()!;
    const method = init.method ?? "GET";
    const sent: Record<string, unknown>[] = init.body ? [JSON.parse(String(init.body))].flat() : [];
    db.sent.push({ method, table, params: url.searchParams, rows: sent });
    if (method === "POST" && db.taken.includes(table)) return Response.json({ code: "23505", message: "Taken" }, { status: 409 });
    if (table === "import_transactions") return Response.json({ imported: 1, skippedItems: [] });
    if (table === "save_transaction_for_key") return Response.json({ status: "saved", record: { id: 1 } });
    const wanted = url.searchParams.get("id")?.match(/^in\.\((.*)\)$/)?.[1].split(",") ?? [ROW.id];
    const stored = db.rows[table] ?? wanted.map((id) => ({ ...ROW, id: Number(id) }));
    const rows = method === "POST" && table !== "change_budget_for_agent" ? sent.map((row) => ({ id: 1, ...row })) : typeof stored === "function" ? stored(url.searchParams) : stored;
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

vi.mock("@/lib/budget/budget-alert-check", async (original) => {
  const real = await original<typeof import("../budget/budget-alert-check")>();
  // It runs on after the answer is sent, so keep it to wait for.
  return { ...real, scheduleCategoryOverBudgetCheck: (id: number, categoryIds?: number[]) => { db.after.push(real.checkCategoryOverBudgetAlerts(id, { categoryIds })); } };
});

beforeEach(() => {
  db.sent = [];
  db.after = [];
  db.taken = [];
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
const NOT_BY_BUDGET = new Set([
  "notification_types", "user_notification_preferences", "transaction_splits", "transaction_tags", "imported_transaction_links",
  "recurring_charge_alerts", "recurring_charge_preferences", "agent_changes",
]);
/** One list for every budget. Anyone may read it, but a change to it reaches everyone. */
const SHARED = new Set(["global_merchants", "global_merchant_patterns"]);
/** Here `account_id` is the bank account, so it says nothing about the budget. */
const BANK_ROWS = ["transactions", "recurring_transactions"];
/** Everything about one of these belongs to its budget, so a select can be held to it through them too. */
const PARENTS = [...BANK_ROWS, "recurring_charges"];

function isHeldToBudget({ method, table, params, rows }: Sent) {
  if (SHARED.has(table)) return method === "GET";
  // It closes the one action this request opened, and can name no other.
  if (table === "finish_agent_action") return true;
  // A retirement plan is a person's and not a budget's, so it's held to whoever made the key.
  if (table === "forecast_settings") return method === "POST" ? rows.every((row) => row.user_id === context.createdBy) : params.get("user_id") === `eq.${context.createdBy}`;
  if (method === "POST") return rows.every((row) => (BANK_ROWS.includes(table) ? row.budget_account_id : row.p_budget ?? row.budget_account_id ?? row.account_id) === BUDGET);
  // A function that only reads takes the budget as an argument.
  if (params.get("p_budget") === String(BUDGET)) return true;
  const joined = PARENTS.filter((parent) => params.get("select")?.includes(`${parent}!inner(`));
  const columns = ["budget_account_id", ...joined.map((parent) => `${parent}.budget_account_id`)];
  if (!BANK_ROWS.includes(table)) columns.push("account_id");
  if (table === "budget_accounts") columns.push("id");
  return columns.some((column) => params.get(column) === OWN);
}

/** Checks everything sent so far, and returns the linked records it asked for. */
function expectOwnBudgetOnly() {
  return new Set(db.sent.flatMap((sent) => {
    const joined = PARENTS.some((table) => sent.params.get("select")?.includes(`${table}!inner(`));
    if (joined || !NOT_BY_BUDGET.has(sent.table)) expect(isHeldToBudget(sent), `${sent.method} ${sent.table}: ${sent.params}`).toBe(true);
    return links(sent.params.get("select") ?? "").filter((link) => BUDGET_RECORDS.has(link.table)).map(({ path }) => {
      expect(sent.params.get(`${path}.account_id`), `${path} on ${sent.table}: ${sent.params}`).toBe(OWN);
      return `${sent.table}: ${path}`;
    });
  }));
}

/** What was changed, apart from the record of who changed it. */
const changed = () => db.sent.filter(({ method, table }) => method !== "GET" && method !== "HEAD" && !table.endsWith("_agent_action"));
const written = () => new Set(changed().map((sent) => sent.table));
/** Each request that may change something opens a record before it and closes it after. */
function expectRecorded(count = 1) {
  const log = db.sent.filter(({ table }) => table.endsWith("_agent_action"));
  expect(log.map(({ table }) => table)).toEqual(Array.from({ length: count }, () => ["start_agent_action", "finish_agent_action"]).flat());
  for (const { rows } of log.filter(({ table }) => table === "start_agent_action")) expect(rows[0]).toMatchObject({ p_budget: BUDGET, p_key: context.apiKeyId });
  const first = db.sent.findIndex(({ method, table }) => method !== "GET" && method !== "HEAD" && table !== "start_agent_action");
  expect(db.sent.findIndex(({ table }) => table === "start_agent_action")).toBeLessThan(first);
}

describe("one budget never reaches another's records", () => {
  it("in anything an API key reads", async () => {
    for (const address of addresses) {
      // An address that fails early would hide the queries it never got to.
      expect((await call(address, "GET"))?.status ?? 200, address).toBeLessThan(500);
    }
    expect(expectOwnBudgetOnly()).toEqual(new Set([
      "goals: linked_account",
      "goals: linked_category",
      "goals: linked_credit_card",
      "goals: linked_loan",
      "goals: funding_category",
      "goals: linked_non_cash_asset",
      "category_monthly_funding: categories",
      "transactions: merchant_groups",
      "transactions: accounts",
      "transactions: credit_cards",
      "transactions: transaction_tags.tags",
      "transactions: splits.category",
      "transactions: transaction_splits.categories",
    ]));
  });

  const caller: Parameters<typeof callTool>[2] = { context, budgets: [], ipAddress: null, userAgent: null };
  it("in anything an agent reads or changes when it has several budgets and names this one", async () => {
    // The connection's first budget is another one, so a tool that misses the name shows up here.
    db.rows.agent_actions = [{ id: "action", tool: "move_money", status: "done", approved_by: context.createdBy, agent_changes: [{ count: 1 }], sample: [], request: {} }];
    const several = { ...caller, context: { ...context, budgetAccountId: 7 }, budgets: [{ id: 7, name: "Personal" }, { id: BUDGET, name: "Rentals" }] };
    for (const tool of AGENT_TOOLS.filter((tool) => !tool.writes)) {
      const result = await callTool(tool, { budget: "Rentals" }, several);
      expect(JSON.parse(result.content[0].text), tool.name).toMatchObject({ budget: tool.name === "get_budget_overview" ? expect.anything() : "Rentals" });
    }
    await callTool(AGENT_TOOLS.find(({ name }) => name === "move_money")!, { ...(CHANGES.move_money as object), budget: "Rentals" }, several);
    const { p_budget, p_request } = db.sent.find(({ table }) => table === "start_agent_action")!.rows[0];
    expect(p_budget).toBe(BUDGET);
    expect(p_request).not.toHaveProperty("budget");
    expectOwnBudgetOnly();
  });
  it("and an agent that names no budget, or a wrong one, gets the names and nothing else", async () => {
    const budgets = [{ id: 7, name: "Personal" }, { id: BUDGET, name: "Rentals" }];
    const tool = AGENT_TOOLS.find(({ name }) => name === "get_accounts")!;
    for (const [input, open, says] of [
      [{}, budgets, 'Say which budget this is about, by its exact name: "Personal" or "Rentals".'],
      [{ budget: "rentals" }, budgets, 'This connection has no budget named "rentals". Say which'],
      // It lost Rentals in the middle of a chat, and the app still asks for it.
      [{ budget: "Rentals" }, budgets.slice(0, 1), 'This connection has no budget named "Rentals".'],
      [{ budget: "Rentals" }, [], "This key opens one budget"],
    ] as const) {
      const result = await callTool(tool, input, { ...caller, budgets: [...open] });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(says);
    }
    expect(db.sent).toEqual([]);
  });
  it("in anything an agent reads", async () => {
    db.rows.agent_actions = [{ id: "action", tool: "move_money", status: "done", approved_by: context.createdBy, agent_changes: [{ count: 1 }], sample: [], request: {} }];
    db.rows.agent_changes = [{ id: 1, table_name: "categories", record_id: "1", record_name: "Row", operation: "changed", before: {}, after: {}, names: {} }];
    for (const tool of AGENT_TOOLS.filter((tool) => !tool.writes)) {
      const result = await callTool(tool, {}, caller);
      expect(result.isError, tool.name).toBeUndefined();
    }
    expect(changed()).toEqual([]);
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

  const CHANGES: Record<string, object> = {
    update_transactions: { transactions: [{ id: 1, envelope: "Other" }] },
    import_transactions: { account: "Bank", transactions: [{ date: "2026-03-04", description: "SHOP", amount: 10, type: "expense" }] },
    review_imports: { approve: [{ id: 1, envelope: "Row", allow_duplicate: true }] },
    update_balances: { balances: [{ name: "Bank", id: 1, kind: "bank_account", balance: 9 }, { name: "Card", kind: "credit_card", balance: 9 }, { name: "Row", kind: "loan", balance: 9 }, { name: "Row", kind: "other_asset", balance: 9 }] },
    record_account_checks: { checks: [{ kind: "bank_account", id: 1, result: "no_transactions", covers_from: "2026-03-01", covers_to: "2026-03-04" }, { kind: "loan", name: "Row", result: "could_not_check", problem: "sign_in_needed" }] },
    update_envelopes: { envelopes: [{ name: "Row", new_name: "New", monthly_budget: 9, balance: 9 }] },
    create_envelopes: { envelopes: [{ name: "Another" }] },
    move_money: { moves: [{ from: "Row", to: "Other", amount: 1, from_balance: 5 }] },
    fund_envelopes: { month: "2026-03", envelopes: [{ name: "Row", amount: 1 }], expected_available: 80 },
    update_income: { income: [{ name: "Row", yearly_income: 9 }] },
    create_goal: { name: "Bike", kind: "save_in_envelope", purpose: "purchase", target_amount: 9, monthly_contribution: 1 },
    update_goals: { goals: [{ name: "Row", target_amount: 9 }] },
  };
  const own: Record<string, Rows> = {
    accounts: [{ ...ROW, name: "Bank", balance: 100, account_type: "checking", include_in_totals: true }],
    credit_cards: [{ ...ROW, name: "Card", current_balance: 0, credit_limit: 50, available_credit: 50, include_in_totals: true }],
    categories: [{ ...ROW, monthly_amount: 1 }, { ...ROW, id: 2, name: "Other", current_balance: 5, monthly_amount: 1 }],
    transactions: [{ ...ROW, transaction_type: "expense", splits: [{ category_id: 1, amount: 10 }] }],
    queued_imports: [{ ...ROW, hash: "hash", status: "pending", transaction_date: ROW.date, merchant: "Shop", amount: 10, transaction_type: "expense", source_batch_id: "batch", target_account_id: 1 }],
    income_streams: [{ ...ROW, annual_income: "5", tax_rate: "0", pay_frequency: "weekly", pre_tax_deduction_items: "[]" }],
    imported_transactions: [], imported_transaction_links: [], merchant_mappings: [], global_merchant_patterns: [],
    change_budget_for_agent: [{ imported: 1, skippedItems: [], failures: [] }],
  };
  it("in anything an agent changes, and each change is recorded", async () => {
    const tools = AGENT_TOOLS.filter((tool) => tool.writes);
    expect(Object.keys(CHANGES)).toEqual(tools.map((tool) => tool.name));
    for (const tool of tools) {
      // Only an upload that isn't here yet adds anything, and only days with none from the bank can be said to have none.
      const upload = { ...own, queued_imports: [], transactions: [], change_budget_for_agent: [{ added: [], brought_back: [] }] };
      Object.assign(db, { sent: [], rows: ["import_transactions", "record_account_checks"].includes(tool.name) ? upload : own });
      const result = await callTool(tool, CHANGES[tool.name] as never, caller);
      expect(result.isError, `${tool.name}: ${JSON.stringify(result.content)}`).toBeUndefined();
      await Promise.all(db.after);
      expect(changed().length, tool.name).toBeGreaterThan(0);
      expectRecorded();
      expectOwnBudgetOnly();
      // An upload only joins the list waiting for review, and reviewing one can add its
      // merchant first. What it does to the budget is saved all at once, or not at all.
      if (tool.name === "review_imports") expect(written()).toContain("change_budget_for_agent");
      // Today's net worth is worked out again after a balance changes.
      else expect(changed().map(({ table }) => table).filter((table) => table !== "net_worth_snapshots"), tool.name).toEqual(["change_budget_for_agent"]);
    }
  });
  it("when an agent names another budget's records", async () => {
    for (const tool of AGENT_TOOLS.filter(({ name, writes }) => writes && !["create_envelopes", "create_goal"].includes(name))) {
      Object.assign(db, { sent: [], rows: { ...own, accounts: [], credit_cards: [], loans: [], non_cash_assets: [], categories: [], transactions: [], queued_imports: [], income_streams: [], goals: [] } });
      const result = await callTool(tool, CHANGES[tool.name] as never, caller);
      expect(result.isError, tool.name).toBe(true);
      expect(changed(), tool.name).toEqual([]);
      expectRecorded();
    }
  });

  const today = formatDateISO(new Date());
  const moved: Record<string, Rows> = {
    recurring_charge_budgets: [{ system: "new", switched_at: "2026-01-01T00:00:00Z", checked_at: null, checked_day: null, checked_revision: null }],
    recurring_charges: [{ id: 1, search_key: "m1", choice: null, recurring_charge_transactions: [{ transaction_id: 1 }], recurring_charge_preferences: [] }],
    recurring_transactions: [],
    transactions: [{ ...ROW, date: today, description: "NETFLIX.COM", transaction_type: "expense", merchant_groups: { display_name: "Netflix" }, transaction_splits: [] }],
    budget_accounts: [{ owner_id: context.createdBy }], account_users: [], user_notification_preferences: [], recurring_charge_messages: [],
    income_streams: [{ name: "Paycheck", annual_income: "52000", tax_rate: "0", pay_frequency: "weekly", pre_tax_deduction_items: "[]" }],
  };
  const fromTransactions = ["transactions: merchant_groups", "transactions: accounts", "transactions: credit_cards", "transactions: transaction_splits.categories"];
  it("in anything read or sent about subscriptions and bills", async () => {
    const server = createServiceRoleClient();
    db.rows = moved;
    for (const address of ["recurring-transactions", "recurring-transactions/[id]"]) await call(address, "GET");
    const agent = AGENT_TOOLS.find((tool) => tool.name === "get_recurring")!;
    const result = await callTool(agent, {}, caller);
    expect(JSON.stringify(result)).toMatch(/Netflix.*Paycheck/);
    await store.readSubscriptions(server, BUDGET, context.createdBy, today);
    await store.backUpCharges(server, BUDGET, context.createdBy);
    expect(expectOwnBudgetOnly()).toEqual(new Set([...fromTransactions, "recurring_transactions: merchant_groups"]));

    Object.assign(db, { sent: [], rows: { ...moved, user_feature_flags: [{ account_id: BUDGET, budget: { name: "Personal" } }] } });
    await checkEveryBudget(server, today);
    // The first two list the budgets to look at.
    expect(db.sent.splice(0, 2).map(({ table }) => table).sort()).toEqual(["recurring_charge_budgets", "user_feature_flags"]);
    expect(db.sent.map(({ table }) => table)).toContain("save_recurring_charges");
    expectOwnBudgetOnly();
  });
  it("and a budget that moved refuses changes through the old addresses", async () => {
    db.rows = moved;
    const bill = { merchant_name: "Bill" };
    for (const [method, path] of [["POST", "recurring-transactions"], ["PATCH", "recurring-transactions/[id]"], ["DELETE", "recurring-transactions/[id]"], ["POST", "recurring-transactions/detect"]] as const)
      expect((await call(path, method, bill)).status, `${method} ${path}`).toBe(409);
    expect(changed()).toEqual([]);
    expectRecorded(4);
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
    ["PATCH", "transactions/[id]", { category_id: 5, amount: 1 }],
    ["POST", "transactions", { description: "Shop", date: "2026-03-04", splits: [{ category_id: 5, amount: 1 }] }],
    ["POST", "merchants/category-rules", { category_id: 5 }],
    ["PATCH", "imports/queue/[id]", { suggested_category_id: 5 }],
    ["POST", "imports/queue/approve-batch", imported],
    ["POST", "imports/queue/[id]/approve", imported],
  ])("when an API key sends %s %s with a link", async (method, path, body) => {
    db.rows = { accounts: [], categories: [], merchant_groups: [], transactions: [{ ...ROW, transaction_splits: [] }] };
    expect((await call(path, method, body)).status).toBe(400);
    expect(changed()).toEqual([]);
    expectRecorded();
  });

  it("and links to its own records still save", async () => {
    expect((await call("transactions/[id]", "PATCH", { merchant_group_id: 1, account_id: 1 })).status).toBe(200);
    expect((await call("goals", "POST", { name: "Goal", goal_type: "envelope", target_amount: 1, linked_account_id: 1 })).status).toBe(201);
    expect(changed().map((sent) => sent.table)).toEqual(["save_transaction_for_key", "goals"]);
    expectRecorded(2);
  });

  const waiting = {
    ...ROW, account_id: BUDGET, hash: "hash", status: "approved", transaction_date: ROW.date, merchant: "Shop", amount: 10,
    transaction_type: "expense", suggested_category_id: 1, source_batch_id: "batch", csv_mapping_template_id: 1, tag_ids: [1],
  };
  const fresh: Record<string, Rows> = {
    // Nothing else from this file is in yet.
    queued_imports: (params) => (params.get("status") === "eq.imported" ? [] : [waiting]),
    merchant_mappings: [], global_merchant_patterns: [],
  };
  const shared = { global_merchant_patterns: [{ id: 1, global_merchant_id: 1 }], global_merchants: [{ id: 1, display_name: "Shop", status: "active" }] };
  const group = { id: 1, display_name: "SHOP", global_merchant_id: null };
  it.each<[string, Record<string, Rows>]>([
    ["from a merchant it has not seen", { merchant_groups: [] }],
    ["from a merchant it has seen", { merchant_mappings: [{ id: 1, merchant_group_id: 1 }] }],
    ["from a merchant like one it has seen", { merchant_mappings: (params) => (params.has("pattern") ? [] : [{ merchant_group_id: 1, normalized_pattern: "SHOP" }]), merchant_groups: [group] }],
    ["from a merchant everyone shares", { ...shared, merchant_groups: [] }],
    ["from a shared merchant it already groups", { ...shared, merchant_groups: [group] }],
    ["from a shared merchant it groups by name", { ...shared, merchant_groups: (params) => (params.get("global_merchant_id") === "eq.1" ? [] : [group]) }],
  ])("when an API key approves an import %s", async (_name, rows) => {
    const chosen = [{ id: "queued-1", splits: [{ categoryId: 1, amount: 10 }] }];
    for (const [path, body] of [["[id]/approve", {}], ["approve-batch", { ids: [1] }], ["approve-batch", { ids: [1], transactionsWithSplits: chosen }]] as const) {
      db.sent = [];
      db.rows = { ...db.rows, ...fresh, ...rows };
      const response = await call(`imports/queue/${path}`, "POST", body);
      expect([response.status, (await response.json()).data?.imported]).toEqual([200, 1]);
      await Promise.all(db.after);
      expectOwnBudgetOnly();
      // The database saves the import in one step, so nothing here writes to its tables.
      for (const table of ["import_transactions", "csv_import_templates", "queued_imports"]) expect(written(), table).toContain(table);
      for (const table of ["transactions", "transaction_splits", "categories", "category_balance_audit"]) expect(written(), table).not.toContain(table);
    }
  });

  it("when an API key rejects an import or tags transactions", async () => {
    expect((await call("imports/queue/[id]/reject", "POST", {})).status).toBe(200);
    expect((await call("tags/bulk-assign", "POST", { transaction_ids: [1, 2], tag_ids: [3] })).status).toBe(200);
    expect(written()).toEqual(new Set(["queued_imports", "transaction_tags"]));
    expectOwnBudgetOnly();
  });

  it("when an API key names another budget's import, transaction or tag", async () => {
    db.rows = { queued_imports: [] };
    expect((await call("imports/queue/[id]/reject", "POST", {})).status).toBe(404);
    db.sent = [];
    for (const table of ["transactions", "tags"]) {
      db.rows = { [table]: [] };
      expect((await call("tags/bulk-assign", "POST", { transaction_ids: [1], tag_ids: [1] })).status, table).toBe(400);
    }
    expect(written()).toEqual(new Set());
  });

  // An address can call any of these, so each has to hold itself to the budget.
  const TAGGING: Record<string, () => Promise<unknown>> = {
    addTagsToTransaction: () => tags.addTagsToTransaction(1, [1]),
    setTransactionTags: () => tags.setTransactionTags(1, [1]),
    removeTagFromTransaction: () => tags.removeTagFromTransaction(1, 1),
    bulkAssignTags: () => tags.bulkAssignTags([1, 2], [1]),
    bulkRemoveTags: () => tags.bulkRemoveTags([1, 2], [1]),
  };
  const FUNCTIONS: Record<string, () => Promise<unknown>> = {
    ...TAGGING,
    getTags: () => tags.getTags(),
    getTagsWithStats: () => tags.getTagsWithStats(),
    getTagById: () => tags.getTagById(1),
    createTag: () => tags.createTag({ name: "Tag" }),
    updateTag: () => tags.updateTag(1, { name: "Tag" }),
    deleteTag: () => tags.deleteTag(1, true),
    mergeTags: () => tags.mergeTags([1], 2),
    getTransactionTags: () => tags.getTransactionTags(1),
    searchTags: () => tags.searchTags("tag"),
    getTagRules: () => tagRules.getTagRules(),
    getTagRuleById: () => tagRules.getTagRuleById(1),
    createTagRule: () => tagRules.createTagRule({ tag_id: 1, rule_type: "merchant", rule_value: "shop" }),
    updateTagRule: () => tagRules.updateTagRule(1, { priority: 1 }),
    deleteTagRule: () => tagRules.deleteTagRule(1),
    applyTagRulesToTransaction: () => tagRules.applyTagRulesToTransaction(1),
    getMerchantGroups: () => merchants.getMerchantGroups(),
    getMerchantGroupsWithStats: () => merchants.getMerchantGroupsWithStats(),
    getMerchantGroupStats: () => merchants.getMerchantGroupStats([1]),
    getMerchantGroup: () => merchants.getMerchantGroup(1),
    getGlobalMerchantForGroup: () => merchants.getGlobalMerchantForGroup(1),
    createMerchantGroup: () => merchants.createMerchantGroup("Shop"),
    updateMerchantGroup: () => merchants.updateMerchantGroup(1, "Shop"),
    deleteMerchantGroup: () => merchants.deleteMerchantGroup(1),
    getMerchantMappings: () => merchants.getMerchantMappings(),
    getMerchantMappingByPattern: () => merchants.getMerchantMappingByPattern("Shop"),
    getMappingsForGroup: () => merchants.getMappingsForGroup(1),
    createMerchantMapping: () => merchants.createMerchantMapping("Shop", "SHOP", 1),
    updateMerchantMapping: () => merchants.updateMerchantMapping(1, { merchant_group_id: 1 }),
    deleteMerchantMapping: () => merchants.deleteMerchantMapping(1),
    ensureGlobalPatternMapped: async () => {
      await merchants.ensureGlobalPatternMapped("Shop", 1);
      expect(written()).toEqual(new Set());
      await merchants.getMerchantGroups();
    },
    getMerchantGroupForDescription: () => merchants.getMerchantGroupForDescription("Shop"),
    getOrCreateMerchantGroup: () => merchants.getOrCreateMerchantGroup("Shop"),
    resolveMerchantGroupIdsForImport: () => merchants.resolveMerchantGroupIdsForImport(["Shop", "SHOP #12"]),
    getMerchantGroupId: () => categoryRules.getMerchantGroupId("Shop"),
    findBestCategoryForMerchant: () => categoryRules.findBestCategoryForMerchant("Shop"),
    learnFromTransaction: () => categoryRules.learnFromTransaction("Shop", 1),
    learnFromImportedTransactions: () => categoryRules.learnFromImportedTransactions([{ merchant: "Shop", categoryId: 1 }]),
    getAllCategoryRules: () => categoryRules.getAllCategoryRules(),
    updateRuleCategory: () => categoryRules.updateRuleCategory(1, 2),
    deleteCategoryRule: () => categoryRules.deleteCategoryRule(1),
  };
  it("in any tag, merchant or rule function an API key can reach", async () => {
    const { normalizeMerchant: _text, ...rules } = categoryRules;
    expect(Object.keys(FUNCTIONS).sort()).toEqual(Object.keys({ ...tags, ...tagRules, ...merchants, ...rules }).sort());
    const mapped = { ...ROW, global_merchant_id: 1, usage_count: 1, confidence_score: 50, display_name: "Shop", normalized_pattern: "SHOP" };
    const known = { merchant_groups: [mapped], merchant_mappings: [mapped], merchant_category_rules: [mapped], global_merchants: [{ ...mapped, status: "active" }], global_merchant_patterns: [mapped] };
    const situations: { rows: Record<string, Rows>; taken?: string[] }[] = [
      { rows: known },
      { rows: { ...known, merchant_mappings: [], merchant_category_rules: [] } },
      // A rule kept by the merchant's name, with no other rule to merge it into.
      { rows: { ...known, merchant_mappings: [], global_merchant_patterns: [], merchant_category_rules: (params) => (params.get("id")?.startsWith("neq") ? [] : [mapped]) } },
      // Another import added the same merchant a moment earlier.
      { rows: known, taken: ["merchant_groups", "merchant_mappings"] },
    ];
    for (const [name, run] of Object.entries(FUNCTIONS)) {
      for (const { rows, taken = [] } of situations) {
        Object.assign(db, { sent: [], rows, taken });
        await runWithExternalApiContext(context, run).catch((error) => { if (rows === known) throw error; });
        expect(db.sent.length, name).toBeGreaterThan(0);
        expectOwnBudgetOnly();
      }
    }
  });

  it.each(Object.entries(TAGGING))("so %s refuses another budget's transactions and tags", async (name, run) => {
    for (const table of name === "removeTagFromTransaction" ? ["transactions"] : ["transactions", "tags"]) {
      db.rows = { [table]: [] };
      await expect(runWithExternalApiContext(context, run)).rejects.toThrow(`One or more ${table} do not belong`);
    }
    expect(written()).toEqual(new Set());
  });

  it("when an API key saves or deletes a transaction, or reorders envelopes", async () => {
    await call("transactions", "POST", { description: "Shop", date: "2026-03-04", category_id: 1, amount: 1 });
    await call("transactions/[id]", "DELETE");
    await call("categories/reorder", "PATCH", { categoryOrders: [{ id: 5, sort_order: 1 }] });
    expect(changed().map(({ method, table }) => `${method} ${table}`)).toEqual(["POST save_transaction_for_key", "POST save_transaction_for_key", "PATCH categories"]);
    expectRecorded(3);
    expectOwnBudgetOnly();
  });

  it("when an API key funds an envelope or moves buffer money", async () => {
    db.rows.change_budget_for_agent = [{ status: "saved", result: { success: true, newBalance: 5 } }];
    for (const [path, body, command] of [
      ["allocations/manual", { categoryId: 1, amount: 5, month: "2026-03-15" }, { kind: "allocate", source: "manual", month: "2026-03-01", allocations: [{ categoryId: 1, amount: 5 }] }],
      ["income-buffer/add", { amount: 5 }, { kind: "buffer-add", amount: 5 }],
      ["income-buffer/fund-month", { amount: 5 }, { kind: "buffer-release", amount: 5 }],
    ] as const) {
      db.sent = [];
      expect((await call(path, "POST", body)).status, path).toBe(200);
      expect(changed().map(({ table, rows }) => [table, rows[0]])).toEqual([["change_budget_for_agent", { p_budget: BUDGET, p_steps: [{ do: "money", command }], p_expected: {} }]]);
      expectRecorded();
      expectOwnBudgetOnly();
    }
    // An envelope this budget doesn't have, or an amount that isn't one, changes nothing.
    Object.assign(db, { sent: [], rows: { categories: [] } });
    expect((await call("allocations/manual", "POST", { categoryId: 5, amount: 5 })).status).toBe(404);
    for (const amount of [0, -5, 0.001, "none"]) expect((await call("income-buffer/add", "POST", { amount })).status, String(amount)).toBe(400);
    expect(changed()).toEqual([]);
  });
});
