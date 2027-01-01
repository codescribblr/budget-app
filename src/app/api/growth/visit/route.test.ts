import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VISIT_COOKIE } from "@/lib/growth/campaigns";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), user: vi.fn(), after: vi.fn() }));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: mocks.after }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({ rpc: mocks.rpc }),
  createClient: async () => ({ auth: { getUser: mocks.user } }),
}));

const visit = { event: "visit", landing: "/features", source: "google", medium: "cpc", campaign: "new-year-2027" };
const origin = "https://jarback.test";
function send(data: object, id: string = crypto.randomUUID(), headers: Record<string, string> = {}) {
  const body = JSON.stringify(data);
  return POST(new NextRequest(origin + "/api/growth/visit", {
    method: "POST", body, headers: {
      origin, cookie: VISIT_COOKIE + "=" + id, "content-type": "application/json",
      "content-length": String(Buffer.byteLength(body)), ...headers,
    },
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_MODE", "production");
  mocks.rpc.mockResolvedValue({ error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("first-party campaign visits", () => {
  it("saves only approved tags and page, with the same anonymous ID for signup", async () => {
    const id = crypto.randomUUID();
    for (const event of ["visit", "signup"]) {
      const answer = await send({ ...visit, event }, id);
      expect(answer.status).toBe(204);
      expect(answer.headers.get("cache-control")).toContain("no-store");
      expect(mocks.rpc).toHaveBeenLastCalledWith("record_campaign_visit", {
        p_id: id, p_landing_page: "/features", p_source: "google",
        p_medium: "cpc", p_campaign: "new-year-2027", p_signup: event === "signup",
      });
    }
    expect(mocks.user).not.toHaveBeenCalled();
  });

  it.each([
    { source: "someone@example.test" }, { medium: "email@example.test" },
    { landing: "/invite/token" }, { campaign: "anything-else" },
    { campaign: "campaign-12345" }, { referrer: "private" }, { userId: "someone" },
  ])("rejects unsupported or identifying data %o", async extra => {
    expect((await send({ ...visit, ...extra })).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects cross-site, oversized, missing cookie and staging requests", async () => {
    expect((await send(visit, undefined, { origin: "https://elsewhere.test" })).status).toBe(403);
    expect((await send(visit, undefined, { "content-length": "10000" })).status).toBe(400);
    expect((await send(visit, "")).status).toBe(400);
    vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_MODE", "staging");
    expect((await send(visit)).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("only links a server-authenticated account, after the response", async () => {
    const id = crypto.randomUUID();
    mocks.user.mockResolvedValueOnce({ data: { user: null } })
      .mockResolvedValueOnce({ data: { user: { id: "new-login" } } });
    expect((await send({ event: "confirmed", userId: "other" }, id)).status).toBe(400);
    await send({ event: "confirmed" }, id);
    expect(mocks.after).not.toHaveBeenCalled();
    await send({ event: "confirmed" }, id);
    expect(mocks.rpc).not.toHaveBeenCalled();
    await mocks.after.mock.calls[0][0]();
    expect(mocks.rpc).toHaveBeenCalledWith("confirm_campaign_signup", { p_id: id, p_user: "new-login" });
  });

  it("bounds writes from a repeated ID without blocking another visit", async () => {
    const id = crypto.randomUUID();
    for (let i = 0; i < 8; i++) await send(visit, id);
    expect((await send(visit, id)).status).toBe(429);
    expect((await send(visit)).status).toBe(204);
    expect(mocks.rpc).toHaveBeenCalledTimes(9);
  });
});
