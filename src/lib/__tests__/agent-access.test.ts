import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { isAllowedRedirect, matchesRedirect, returnUrl } from "../agents/oauth";
import { resourceMetadata, signInMetadata } from "../agents/config";
import { limitRegistrations } from "../agents/http";
import { AGENT_TOOLS, allowedTools, inputFor, inTurn } from "../agents/server";
import { accessOf, accessPermissions, AGENT_ACCESS } from "../external-api/scopes";
import { getExternalApiAccountOverride, runWithAgentAction, runWithExternalApiOverride } from "../external-api-overrides";
import { createServiceRoleClient } from "../supabase/server";

describe("where an agent may send people back to", () => {
  it.each([
    ["https://claude.ai/api/mcp/auth_callback", true],
    ["http://127.0.0.1:8123/callback", true],
    ["http://example.com/callback", false],
    ["http://localhost.example.com/callback", false],
    ["https://user:pass@example.com/callback", false],
    ["https://example.com/callback#part", false],
    ["javascript:alert(1)", false],
    ["myapp://callback", false],
  ])("%s", (address, allowed) => expect(isAllowedRedirect(address)).toBe(allowed));

  it("needs the exact address, except for the port on the person's own computer", () => {
    expect(matchesRedirect(["https://a.test/cb"], "https://a.test/cb")).toBe(true);
    expect(matchesRedirect(["https://a.test/cb"], "https://a.test/cb/other")).toBe(false);
    expect(matchesRedirect(["https://a.test/cb"], "https://a.test:8443/cb")).toBe(false);
    expect(matchesRedirect(["http://localhost:1/cb"], "http://127.0.0.1:2/cb")).toBe(true);
    expect(matchesRedirect(["http://localhost:1/cb"], "http://127.0.0.1:2/other")).toBe(false);
    expect(matchesRedirect(["https://a.test/cb"], "http://localhost:2/cb")).toBe(false);
  });

  it("keeps the app's own query and state, and says who answered", () => {
    const url = new URL(returnUrl("https://a.test/cb?keep=1", "https://jarback.test", "a b+c&d", { code: "x" }));
    expect(Object.fromEntries(url.searchParams)).toEqual({ keep: "1", code: "x", iss: "https://jarback.test", state: "a b+c&d" });
  });
});

it("tells ChatGPT what it needs to sign in and stay signed in", async () => {
  const site = "https://jarback.test";
  const [resource, signIn] = await Promise.all([resourceMetadata(site).json(), signInMetadata(site).json()]);
  expect(resource).toMatchObject({ resource: `${site}/mcp`, authorization_servers: [signIn.issuer], scopes_supported: ["budget:read", "budget:write"] });
  expect(signIn).toMatchObject({
    issuer: site,
    registration_endpoint: `${site}/oauth/register`,
    scopes_supported: ["budget:read", "budget:write", "offline_access"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  });
});

it("limits how many apps can register in an hour, from one address and in all", () => {
  const from = (ip: string) => new Request("https://jarback.test", { headers: { "cf-connecting-ip": ip } });
  for (let i = 0; i < 300; i++) limitRegistrations(from("192.0.2.1"), 0);
  expect(() => limitRegistrations(from("192.0.2.1"), 0)).toThrow("Too many new apps");
  expect(() => limitRegistrations(from("192.0.2.2"), 0)).not.toThrow();
  const later = 3_600_001;
  expect(() => limitRegistrations(from("192.0.2.1"), later)).not.toThrow();
  for (let i = 1; i < 2000; i++) limitRegistrations(from(`address ${i}`), later);
  expect(() => limitRegistrations(from("192.0.2.3"), later)).toThrow("Too many new apps");
});

describe("an agent asking many things at once", () => {
  const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

  it("has every question answered, a few at a time", async () => {
    let [running, most] = [0, 0];
    const read = async () => {
      most = Math.max(most, ++running);
      await pause();
      running--;
    };
    await Promise.all(["a", "b", "c"].flatMap((connection) => Array.from({ length: 8 }, () => inTurn(connection, read))));
    expect([running, most]).toEqual([0, 4]);
  });

  it("is turned away at the ninth, without holding up anyone else", async () => {
    const eight = Array.from({ length: 8 }, () => inTurn("a", pause));
    await expect(inTurn("a", pause)).rejects.toThrow("Rate limit exceeded");
    await inTurn("b", pause);
    await Promise.all(eight);
    await inTurn("a", pause);
  });

  it("gives its place back when a read fails", async () => {
    const fail = () => inTurn("a", async () => { throw new Error("no"); });
    for (let i = 0; i < 9; i++) await expect(fail()).rejects.toThrow("no");
    await inTurn("a", pause);
  });
});

describe("the tools a connection sees", () => {
  const seen = (permissions: string[]) => allowedTools(permissions as never).map((tool) => tool.name);
  const changes = AGENT_TOOLS.filter((tool) => tool.writes).map((tool) => tool.name);

  it("are only the ones its key may use", () => {
    expect(seen(["goals:read"])).toEqual(["get_goals"]);
    expect(seen(["goals:write"])).not.toContain("get_income");
    expect(seen(["categories:read"])).toEqual([]);
    expect(seen([])).toEqual([]);
  });

  it("can't change anything when it is read-only, and are all there when it isn't", () => {
    expect(seen(accessPermissions("read")).filter((name) => changes.includes(name))).toEqual([]);
    expect(seen(accessPermissions("change"))).toEqual(AGENT_TOOLS.map((tool) => tool.name));
  });

  it("can only update balances and upload when that is all the owner allowed", () => {
    expect(seen(accessPermissions("upload")).filter((name) => changes.includes(name))).toEqual(["import_transactions", "update_balances", "record_account_checks"]);
  });

  it("ask which budget only when there are several, and list their names", () => {
    const names = [{ id: 1, name: "Personal" }, { id: 2, name: "Rentals" }];
    for (const tool of AGENT_TOOLS) {
      const [one, several] = [inputFor(tool, names.slice(0, 1)), inputFor(tool, names)].map((input) => z.toJSONSchema(input, { io: "input" }));
      expect(one.properties, tool.name).not.toHaveProperty("budget");
      expect(several.properties!.budget, tool.name).toMatchObject({ enum: ["Personal", "Rentals"] });
      expect(several.required, tool.name).toContain("budget");
    }
    const [overview] = AGENT_TOOLS;
    expect(inputFor(overview, names).safeParse({}).error?.issues[0].message).toContain('"Personal" or "Rentals"');
  });

  it("match what Settings says it can do", () => {
    expect(AGENT_ACCESS.map((access) => accessOf(accessPermissions(access)))).toEqual([...AGENT_ACCESS]);
    expect([accessOf(null), accessOf(["goals:write"]), accessOf(["accounts:write"])]).toEqual(["read", "change", "upload"]);
  });
});

describe("the server's database client", () => {
  const actionSent = async () => {
    const send = vi.fn<typeof fetch>(async () => Response.json([]));
    vi.stubGlobal("fetch", send);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "key");
    await createServiceRoleClient().from("goals").select("id");
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    return new Headers(send.mock.calls[0][1]?.headers).get("x-agent-action");
  };
  it("says which recorded action a change belongs to, and nothing outside one", async () => {
    expect(await runWithAgentAction("action-1", actionSent)).toBe("action-1");
    expect(await actionSent()).toBeNull();
  });
});

it("keeps each request on its own budget when several run at once", async () => {
  const seen = await Promise.all(
    [1, 2, 3, 4].map((accountId) =>
      runWithExternalApiOverride({ auth: { userId: `${accountId}`, supabase: {} as never }, accountId }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 10 - accountId * 2));
        return getExternalApiAccountOverride();
      }),
    ),
  );
  expect(seen).toEqual([1, 2, 3, 4]);
  expect(getExternalApiAccountOverride()).toBeNull();
});
