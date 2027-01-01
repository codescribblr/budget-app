import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";
import { GET as detail } from "./[id]/route";

const db = vi.hoisted(() => ({ admin: vi.fn(), rpc: vi.fn(), from: vi.fn(), getUserById: vi.fn() }));
vi.mock("@/lib/admin", () => ({ requireAdmin: db.admin }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({ auth: { admin: { getUserById: db.getUserById } }, from: db.from, rpc: db.rpc }),
}));

const url = "https://jarback.test/api/admin/users";
const list = (params = "") => GET(new Request(url + params));
const getUser = () => detail(new NextRequest(url + "/reader"), { params: Promise.resolve({ id: "reader" }) });

beforeEach(() => {
  vi.resetAllMocks();
  db.admin.mockResolvedValue({ user: { id: "admin" } });
  db.rpc.mockResolvedValue({ data: { total: 0, users: [] }, error: null });
});

describe("admin directory", () => {
  it("authorizes both requests before looking up a single user", async () => {
    db.admin.mockRejectedValue(new Error("not an admin"));
    expect((await list()).status).toBe(403);
    expect((await getUser()).status).toBe(403);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.getUserById).not.toHaveBeenCalled();
  });

  it("sends the requested page and a literal search to the same filtered query", async () => {
    const search = "O'Neil%_@example.test";
    db.rpc.mockResolvedValueOnce({ data: { total: 51, users: [{ id: "reader" }] } });
    const response = await list(`?filter=delinquent&admins=exclude&search=${encodeURIComponent(search)}&page=2`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("admin_user_directory", {
      p_page: 2, p_per_page: 50, p_search: search, p_filter: "delinquent", p_include_admin: false,
    });
    expect(await response.json()).toEqual({ total: 51, users: [{ id: "reader" }], page: 2, perPage: 50 });
  });

  it.each(["all", "trial", "subscribed", "unverified", "ending"])("supports the %s report link", async filter => {
    expect((await list(`?filter=${filter}`)).status).toBe(200);
    expect(db.rpc).toHaveBeenCalledWith("admin_user_directory", {
      p_page: 1, p_per_page: 50, p_search: "", p_filter: filter, p_include_admin: true,
    });
  });

  it.each(["?filter=missing", "?page=1.5", "?page=0", "?admins=no", "?perPage=101", "?search=" + "a".repeat(321)])(
    "rejects invalid directory parameters (%#)", async query => {
      expect((await list(query)).status).toBe(400);
      expect(db.rpc).not.toHaveBeenCalled();
    },
  );

  it("reports a failed search without hiding it as an empty result or exposing database details", async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: { message: "private detail" } });
    const response = await list();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private detail");
  });

  it("keeps the login's own sign-in time and uses aggregate setup and AI counts", async () => {
    const lastSignInAt = "2026-04-02T01:23:45Z";
    db.getUserById.mockResolvedValue({ data: { user: { id: "reader", last_sign_in_at: lastSignInAt } } });
    db.rpc.mockResolvedValue({ data: { wizardCompleted: true, today: { chat: 1 }, allTime: { chat: 1516 }, totalRequests: 1516 } });
    db.from.mockReturnValue({
      select: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null }),
      is: vi.fn().mockResolvedValue({ data: [] }), eq: vi.fn().mockReturnThis(), data: [],
    });
    const response = await getUser();
    expect(response.status).toBe(200);
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("admin_user_summary", {
      p_user: "reader", p_since: expect.stringMatching(/T00:00:00.000Z$/),
    });
    expect(db.from).not.toHaveBeenCalledWith("usage_events");
    const user = await response.json();
    expect(user).toMatchObject({ lastSignInAt, wizardCompleted: true, aiUsage: { totalRequests: 1516 } });
    expect(user).not.toHaveProperty("lastActivityAt");
  });
});
