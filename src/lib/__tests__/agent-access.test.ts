import { describe, expect, it } from "vitest";
import { isAllowedRedirect, matchesRedirect, returnUrl } from "../agents/oauth";
import { limitRegistrations } from "../agents/http";
import { AGENT_TOOLS } from "../agents/server";
import { hasScope } from "../external-api/scopes";
import { getExternalApiAccountOverride, runWithExternalApiOverride } from "../external-api-overrides";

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

it("limits how many apps one address can register in an hour", () => {
  const from = (ip: string) => new Request("https://jarback.test", { headers: { "cf-connecting-ip": ip } });
  for (let i = 0; i < 60; i++) limitRegistrations(from("192.0.2.1"), 0);
  expect(() => limitRegistrations(from("192.0.2.1"), 0)).toThrow("Too many new apps");
  expect(() => limitRegistrations(from("192.0.2.2"), 0)).not.toThrow();
  expect(() => limitRegistrations(from("192.0.2.1"), 3_600_001)).not.toThrow();
});

it("offers an agent only the tools its key may read", () => {
  const seen = (permissions: string[]) =>
    AGENT_TOOLS.filter((tool) => tool.needs.every((section) => hasScope(permissions as never, section, "read"))).map((tool) => tool.name);
  expect(seen(["goals:read"])).toEqual(["get_goals"]);
  expect(seen(["categories:read"])).toEqual([]);
  expect(seen([])).toEqual([]);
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
