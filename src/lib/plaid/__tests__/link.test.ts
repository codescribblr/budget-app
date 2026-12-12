import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const rows = vi.hoisted(() => ({
  session: null as any,
  items: [] as any[],
  health: "connected",
  discoveries: [] as string[],
}));
vi.mock("../service", async () => {
  const original =
    await vi.importActual<typeof import("../service")>("../service");
  function from(table: string) {
    const sessions = table === "plaid_link_sessions";
    let filters: [string, unknown][] = [],
      patch: Record<string, unknown> | undefined;
    const builder = {
      select: () => builder,
      eq: (key: string, v: unknown) => {
        filters.push([key, v]);
        return builder;
      },
      update: (v: any) => {
        patch = v;
        return builder;
      },
      insert: (v: any) => {
        if (rows.session) return { error: true };
        rows.session = { ...v };
        return { error: null, data: rows.session };
      },
      upsert: (v: any) => {
        rows.items.push({ mappings: [], ...v });
        return { error: null };
      },
      maybeSingle: async () => {
        const item = (sessions ? [rows.session] : rows.items).find(
          (r) => r && filters.every(([k, v]) => r[k] === v),
        );
        if (item && patch) Object.assign(item, patch);
        return { data: item ? { ...item } : null, error: null };
      },
    };
    return builder;
  }
  return {
    ...original,
    db: () => ({ from }),
    listItems: async () => rows.items,
    sync: async (_p: unknown, item: { id: string }) => {
      rows.discoveries.push(item.id);
      return { status: rows.health };
    },
  };
});
import { start, finish } from "../link";
import { seal, ProviderError } from "../provider";
const call = vi.fn();
const p = { budget: 7, owner: "owner", call };
const create = {
  link_token: "link-test",
  hosted_link_url: "https://secure.plaid.com/link/test",
  expiration: new Date(Date.now() + 60000).toISOString(),
};
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://jarback.com");
  vi.stubEnv("ENCRYPTION_KEY", "4a".repeat(32));
  rows.session = null;
  rows.items = [];
  rows.discoveries = [];
  rows.health = "connected";
  call.mockReset();
});
afterEach(() => vi.unstubAllEnvs());
async function open() {
  call.mockResolvedValueOnce(create);
  await start(p, null);
  return { ...rows.session };
}
describe("hosted bank sign-in", () => {
  it.each([false, true])("uses the Jarback webhook and return page (modern=%s)", async modern => {
    // Check both the production setting and the canonical fallback.
    if (!modern) vi.stubEnv("NEXT_PUBLIC_APP_URL", undefined);
    call.mockResolvedValueOnce(create);
    await start(p, null, modern);
    expect(call).toHaveBeenCalledWith("/link/token/create", expect.objectContaining({
      client_name: "Jarback",
      webhook: "https://jarback.com/api/webhooks/plaid/7",
      hosted_link: expect.objectContaining({
        completion_redirect_uri:
          `https://jarback.com${modern ? "/new" : ""}/settings/automatic-imports?plaidReturn=${rows.session.id}`,
      }),
    }));
  });
  it("resumes the existing link and handles a delayed return without exchanging twice", async () => {
    const s = await open();
    expect((await start(p, null)).url).toBe(create.hosted_link_url);
    expect(call).toHaveBeenCalledTimes(1);
    call.mockResolvedValueOnce({ link_sessions: [] });
    expect((await finish(p, s))?.phase).toBe("open");
    call
      .mockResolvedValueOnce({
        link_sessions: [
          {
            results: {
              item_add_results: [
                {
                  institution: { name: "Bank", institution_id: "b" },
                  public_token: "public",
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({ item_id: "item", access_token: "secret-token" });
    const done = await finish(p, s);
    expect(done?.phase).toBe("complete");
    expect(rows.items).toHaveLength(1);
    expect(JSON.stringify(rows.items)).not.toContain("secret-token");
    await finish(p, done!);
    expect(rows.discoveries).toEqual([s.id]);
    expect(
      call.mock.calls.filter((c) => c[0].includes("exchange")),
    ).toHaveLength(1);
  });
  it("discovers accounts after a saved exchange even if the browser never returns", async () => {
    const s = await open();
    rows.session.phase = "exchanging";
    rows.items = [{ id: s.id, account_id: p.budget, mappings: [] }];
    const done = await finish(p, { ...rows.session });
    expect(done?.phase).toBe("complete");
    expect(rows.discoveries).toEqual([s.id]);
    expect(call.mock.calls.some(([path]) => path.includes("exchange"))).toBe(false);
  });
  it.each(["EXIT", "expired"])(
    "handles cancelled, failed MFA or expired sessions (%s)",
    async (reason) => {
      const s = await open();
      if (reason === "expired") s.expires_at = new Date(0).toISOString();
      call.mockResolvedValueOnce({
        link_sessions: [
          {
            events:
              reason === "EXIT"
                ? [
                    {
                      event_name: "EXIT",
                      event_metadata: { error_code: "INVALID_MFA" },
                    },
                  ]
                : [],
          },
        ],
      });
      expect((await finish(p, s))?.phase).toBe("ended");
      expect(rows.items).toHaveLength(0);
    },
  );
  it.each([
    ["INSTITUTION_NOT_RESPONDING", "temporarily unavailable"],
    ["INVALID_MFA", "new verification request"],
    ["INVALID_CREDENTIALS", "username and password"],
    ["ITEM_LOCKED", "unlock access"],
    ["PRODUCTS_NOT_SUPPORTED", "does not support"],
    ["INTERNAL_SERVER_ERROR", "could not finish"],
  ])(
    "explains %s after a code-less exit without exchanging tokens",
    async (error_code, expected) => {
      const s = await open();
      call.mockResolvedValueOnce({
        link_sessions: [
          {
            events: [
              {
                event_name: "ERROR",
                timestamp: "2026-01-02T12:04:00Z",
                event_metadata: {
                  error_code,
                  institution_name: "Example Bank",
                },
              },
              {
                event_name: "ERROR",
                timestamp: "2026-01-02T12:01:00Z",
                event_metadata: { error_code: "INVALID_UPDATED_USERNAME" },
              },
              { event_name: "EXIT", timestamp: "2026-01-02T12:05:00Z" },
            ],
          },
        ],
      });
      const result = await finish(p, s);
      expect(result?.phase).toBe("ended");
      expect(result?.message).toContain(expected);
      expect(rows.items).toHaveLength(0);
    },
  );
  it("repairs the original item through update mode, including MFA, without exchanging another token", async () => {
    const item = {
      id: "repair-id",
      account_id: 7,
      item_id: "item",
      client_user_id: "original-user",
      access_secret: seal("plaid-item:7:item", "test-access"),
    } as any;
    rows.items = [item];
    call.mockResolvedValueOnce(create);
    await start(p, item);
    expect(call.mock.calls[0][1]).toMatchObject({
      access_token: "test-access",
      user: { client_user_id: "original-user" },
    });
    expect(call.mock.calls[0][1].products).toBeUndefined();
    call.mockResolvedValueOnce({
      link_sessions: [{ events: [{ event_name: "HANDOFF" }] }],
    });
    expect((await finish(p, { ...rows.session }))?.result_id).toBe(item.id);
    expect(call.mock.calls.some((c) => c[0].includes("exchange"))).toBe(false);
  });
  it("protects ambiguous token exchanges and does not allocate another connection", async () => {
    const s = await open();
    call
      .mockResolvedValueOnce({
        link_sessions: [
          {
            results: {
              item_add_results: [
                {
                  institution: { name: "Bank", institution_id: "b" },
                  public_token: "public",
                },
              ],
            },
          },
        ],
      })
      .mockRejectedValueOnce(Error("network"));
    await expect(finish(p, s)).rejects.toThrow();
    expect(rows.session.phase).toBe("exchanging");
    rows.session.expires_at = new Date(0).toISOString();
    await expect(start(p, null)).rejects.toThrow();
    expect(rows.session.phase).toBe("uncertain");
  });
  it("keeps an existing institution and refuses a second exchange", async () => {
    const s = await open();
    rows.items = [{ id: "existing", institution_id: "b" }];
    call.mockResolvedValueOnce({
      link_sessions: [
        {
          results: {
            item_add_results: [
              {
                institution: { name: "Bank", institution_id: "b" },
                public_token: "p",
              },
            ],
          },
        },
      ],
    });
    expect((await finish(p, s))?.phase).toBe("ended");
    expect(rows.items).toHaveLength(1);
  });
  it("can retry link creation after a provider error", async () => {
    call.mockRejectedValueOnce(new ProviderError("INSTITUTION_DOWN"));
    await expect(start(p, null)).rejects.toThrow();
    expect(rows.session.phase).toBe("ended");
    call.mockResolvedValueOnce(create);
    expect((await start(p, null)).url).toBe(create.hosted_link_url);
  });
});
