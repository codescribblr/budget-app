import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), budget: vi.fn(), rpc: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: mocks.budget }));
vi.mock("@/lib/admin", () => ({ requireAdmin: mocks.admin }));
vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: () => ({ rpc: mocks.rpc }) }));

import { GET, POST, PUT } from "@/app/api/usage/route";
import { GET as GET_REPORT } from "@/app/api/admin/usage/route";

const person = "00000000-0000-0000-0000-000000000010";
const send = (body: unknown) => POST(new Request("http://localhost/api/usage", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
const good = { event: "page_opened", page: "home" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.auth.mockResolvedValue({ user: { id: person } });
  mocks.admin.mockResolvedValue({ user: { id: person } });
  mocks.budget.mockResolvedValue(1);
  mocks.rpc.mockResolvedValue({ data: true, error: null });
});

describe("what can be saved", () => {
  it("saves named events for the signed-in person in their open budget", async () => {
    const events = [good, { event: "envelope_opened", page: "envelope", envelope: 42 }, { event: "feature_used", page: "payday", feature: "fund_envelopes" }];
    const response = await send({ device: "phone", events });
    expect(await response.json()).toEqual({ on: true });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("record_usage", { p_user: person, p_budget: 1, p_device: "phone", p_events: events });
  });

  // Every place someone could try to put money, a name or a sentence. Nothing is
  // trimmed or guessed at: the whole request is refused and the database isn't called.
  const words = ["42.50", "$42.50", "4250", "Groceries", "groceries", "corner_market", "Corner Market", "moved 40 to food", "sample@example.test", ""];
  const attempts: [string, unknown][] = [
    ...words.flatMap((word): [string, unknown][] => [
      [`page "${word}"`, { ...good, page: word }],
      [`tool "${word}"`, { event: "feature_used", page: "home", feature: word }],
      [`event "${word}"`, { event: word, page: "home" }],
      [`envelope "${word}"`, { event: "envelope_opened", page: "envelope", envelope: word }],
    ]),
    ...["amount", "balance", "merchant", "description", "name", "search", "note", "message", "url", "path", "title", "metadata", "user_id", "envelope"].map((field): [string, unknown] => [`an extra "${field}"`, { ...good, [field]: field === "amount" ? 42.5 : "Corner Market" }]),
    ["an envelope with cents", { event: "envelope_opened", page: "envelope", envelope: 42.5 }],
    ["a page that is a list", { ...good, page: ["home"] }],
    ["a tool that is an object", { event: "feature_used", page: "home", feature: { name: "Corner Market" } }],
  ];
  it.each(attempts)("refuses %s", async (_, event) => {
    expect((await send({ device: "phone", events: [good, event] })).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("refuses extras beside the events, other devices, too many events and things it can't read", async () => {
    for (const body of [{ device: "phone", events: [good], note: "Secret" }, { device: "My phone", events: [good] }, { device: "phone", events: Array(41).fill(good) }, { device: "phone", events: [] }, "Secret words", "null", []])
      expect((await send(body)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("answers plainly when someone is signed out, has no budget, or the database has trouble", async () => {
    mocks.auth.mockRejectedValueOnce(new Error("Unauthorized"));
    expect((await send({ device: "phone", events: [good] })).status).toBe(401);
    mocks.budget.mockResolvedValueOnce(null);
    expect((await send({ device: "phone", events: [good] })).status).toBe(409);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "relation does not exist" } });
    const failed = await send({ device: "phone", events: [good] });
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("relation");
  });
});

describe("the person's choice", () => {
  const choose = (body: unknown) => PUT(new Request("http://localhost/api/usage", { method: "PUT", body: JSON.stringify(body) }));
  it("reads and saves it for the signed-in person only", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await (await GET()).json()).toEqual({ on: false });
    expect(mocks.rpc).toHaveBeenLastCalledWith("usage_is_on", { p_user: person });
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await (await choose({ on: false })).json()).toEqual({ on: false });
    expect(mocks.rpc).toHaveBeenLastCalledWith("set_usage_choice", { p_user: person, p_on: false });
    for (const body of [{}, { on: "no" }, { on: false, user_id: "someone-else" }]) expect((await choose(body)).status).toBe(400);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
});

describe("the admin page's numbers", () => {
  const ask = (query = "") => GET_REPORT(new Request(`http://localhost/api/admin/usage${query}`));
  it("belongs to admins", async () => {
    mocks.admin.mockRejectedValueOnce(new Error("Unauthorized"));
    expect((await ask()).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("asks for totals, and for the reader's own envelopes only", async () => {
    mocks.rpc.mockImplementation(async (name: string) => ({ error: null, data: { usage_report: { people: 2 }, usage_who: { changes: [] }, usage_envelopes: [{ name: "Sample" }] }[name] }));
    expect(await (await ask("?days=90&zone=America/New_York&who=others")).json()).toEqual({ people: 2, changes: [], mine: [{ name: "Sample" }] });
    const scope = { p_days: 90, p_zone: "America/New_York", p_without: person };
    expect(mocks.rpc.mock.calls).toEqual([["usage_report", scope], ["usage_who", scope], ["usage_envelopes", { p_user: person, p_budget: 1, p_days: 90 }]]);
  });

  it("refuses other periods and made-up time zones, and explains trouble plainly", async () => {
    for (const query of ["?days=9999", "?zone=Nowhere/Land", "?who=someone"]) expect((await ask(query)).status).toBe(400);
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "secret detail" } });
    const failed = await ask();
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("secret detail");
  });
});
