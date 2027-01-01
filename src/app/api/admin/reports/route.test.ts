import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const mock = vi.hoisted(() => ({ admin: vi.fn(), rpc: vi.fn(), words: vi.fn() }));
vi.mock("@/lib/admin", () => ({ requireAdmin: mock.admin }));
vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: () => ({ rpc: mock.rpc }) }));
vi.mock("@/lib/usage/server", () => ({ knownWords: mock.words }));
vi.mock("@/lib/notifications/signup-email", () => ({ signupEmailReady: () => true }));

const get = (query = "") => GET(new Request("https://jarback.com/api/admin/reports?" + query));
beforeEach(() => {
  vi.resetAllMocks();
  mock.admin.mockResolvedValue({ user: { id: "verified-reader" } });
  mock.words.mockReturnValue({ sends: ["/api/transactions"] });
  mock.rpc.mockImplementation((name: string) => Promise.resolve({
    data: name === "admin_growth" ? { mail: { mine: true } } : { issues: [] },
  }));
});

it("checks the admin before using privileged reports", async () => {
  mock.admin.mockRejectedValue(Error("Unauthorized"));
  expect((await get()).status).toBe(403);
  expect(mock.rpc).not.toHaveBeenCalled();
});
it.each(["days=0", "days=40000", "days=7.1", "admins=1", "reader=other"])("rejects bad parameters %s", async q => {
  expect((await get(q)).status).toBe(400);
  expect(mock.rpc).not.toHaveBeenCalled();
});
it("uses one clock and one scope, the signed-in reader, and named tool actions", async () => {
  const response = await get();
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const report = await response.json();
  expect(report.growth.mail).toEqual({ mine: true, ready: true });
  expect(report.admins).toBe(false);
  const scope = { p_start: report.period.start, p_previous: report.period.previous, p_end: report.period.end, p_include_admin: false };
  expect(mock.rpc).toHaveBeenCalledWith("admin_growth", {
    ...scope, p_reader: "verified-reader", p_names: expect.objectContaining({ "POST /api/transactions": "add_transaction" }),
  });
  expect(mock.rpc).toHaveBeenCalledWith("admin_reliability", scope);
});
it("includes admins only when requested", async () => {
  expect((await (await get("days=1&admins=include")).json()).admins).toBe(true);
  for (const [, params] of mock.rpc.mock.calls) expect(params.p_include_admin).toBe(true);
});
it("keeps reliability available when the tool dictionary is missing", async () => {
  mock.words.mockReturnValue({ sends: [] });
  const report = await (await get()).json();
  expect(report.growth).toBeNull();
  expect(report.reliability).toEqual({ issues: [] });
});
it("does not expose an internal error as a zero", async () => {
  mock.rpc.mockResolvedValueOnce({ data: null, error: "private detail" });
  expect((await (await get()).json()).growth).toBeNull();
  mock.rpc.mockRejectedValue(Error("private detail"));
  const response = await get();
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private detail");
});
