import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authenticateAgentKey, createAgentKey, renewAgentKey, setAgentAccess } from "../agents/keys";
import { agentSource } from "../agents/source";
import { authenticateApiKeyRequest } from "../external-api/auth";
import { AGENT_KEY_PREFIX, generateApiKeySecret, getKeyPrefix, hashApiKey } from "../external-api/key-crypto";
import { accessPermissions } from "../external-api/scopes";

const ID = "11111111-1111-4111-8111-111111111111";
const secret = generateApiKeySecret(AGENT_KEY_PREFIX);
const row = {
  id: ID, budget_account_id: 1, created_by: "owner", name: "Codex", host: null, key_prefix: getKeyPrefix(secret), key_hash: hashApiKey(secret),
  permissions: ["accounts:read"], revoked_at: null, last_used_at: null, created_at: "2026-01-01T00:00:00Z", expires_at: "2999-01-01T00:00:00Z",
};
const budget = { owner_id: "owner", deleted_at: null };

/** Every request sent to the database, answered from `tables`. */
let sent: { method: string; url: URL; body: Record<string, unknown> }[];
let tables: Record<string, object[]>;

beforeEach(() => {
  sent = [];
  tables = { api_keys: [row], budget_accounts: [budget], budget_subscription: [{ user_id: "owner", tier: "premium", status: "active" }] };
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "key");
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const body = init.body ? JSON.parse(String(init.body)) : {};
    sent.push({ method: init.method ?? "GET", url, body });
    const rows = tables[url.pathname.split("/").pop()!].map((item) => (init.method === "GET" ? item : { ...item, ...body }));
    return Response.json(new Headers(init.headers).get("accept")?.includes("pgrst.object") ? rows[0] : rows);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const changes = () => sent.filter((request) => request.method !== "GET");

it("opens a budget for an agent, and nothing in the regular API", async () => {
  expect(await authenticateAgentKey(secret)).toMatchObject({ budgetAccountId: 1, keyName: "Codex", permissions: ["accounts:read"] });
  sent = [];
  await expect(authenticateApiKeyRequest(`Bearer ${secret}`)).rejects.toThrow("only works at /mcp");
  expect(sent).toEqual([]);
});

it.each([
  ["has expired", "Get a new one in Jarback", () => (tables.api_keys = [{ ...row, expires_at: "2020-01-01T00:00:00Z" }])],
  ["was for someone who no longer owns the budget", "no longer opens a budget", () => (tables.budget_accounts = [{ ...budget, owner_id: "someone else" }])],
  ["was for a deleted budget", "no longer opens a budget", () => (tables.budget_accounts = [{ ...budget, deleted_at: "2026-01-01T00:00:00Z" }])],
  ["isn't the one that was saved", "Invalid", () => (tables.api_keys = [{ ...row, key_hash: hashApiKey("another") }])],
])("is refused when it %s", async (_when, says, change) => {
  change();
  await expect(authenticateAgentKey(secret)).rejects.toThrow(says);
});

it("starts read-only, lasts a year, and is saved only as a hash", async () => {
  const made = await createAgentKey(1, "owner", "Codex");
  const [{ body }] = changes();
  expect(made.secret.startsWith(AGENT_KEY_PREFIX)).toBe(true);
  expect(body.permissions).toEqual(accessPermissions("read"));
  expect(Math.round((Date.parse(String(body.expires_at)) - Date.now()) / 86_400_000)).toBe(365);
  expect(JSON.stringify(body)).not.toContain(made.secret);
  expect(made.connection).toMatchObject({ name: "Codex", has_key: true, access: "read" });
  expect(made.connection).not.toHaveProperty("key_prefix");
});

it("is replaced in place, for this budget's own agent keys only", async () => {
  const renewed = await renewAgentKey(1, "owner", ID);
  const [{ url, body }] = changes();
  expect(renewed?.secret).not.toBe(secret);
  expect(body.key_prefix).toBe(getKeyPrefix(renewed!.secret));
  // What it may do and what it is called stay as they were.
  expect(body).not.toHaveProperty("permissions");
  expect(body).not.toHaveProperty("name");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ id: `eq.${ID}`, budget_account_id: "eq.1", key_prefix: `like.${AGENT_KEY_PREFIX}%`, revoked_at: "is.null" });
});

it("switches access without an `or` filter on the update, which PostgREST refuses", async () => {
  expect(await setAgentAccess(1, ID, "upload")).toBe(true);
  const [{ url, body }] = changes();
  expect(body.permissions).toEqual(accessPermissions("upload"));
  expect(url.searchParams.has("or")).toBe(false);
  expect(url.searchParams.get("budget_account_id")).toBe("eq.1");
  tables.api_keys = [];
  expect(await setAgentAccess(1, ID, "change")).toBe(false);
  expect(changes()).toHaveLength(1);
});

it("says where an agent connects from in words", () => {
  expect([null, "127.0.0.1", "chatgpt.com"].map(agentSource)).toEqual(["API key", "On your computer", "chatgpt.com"]);
});
