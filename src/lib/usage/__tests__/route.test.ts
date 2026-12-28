import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), budget: vi.fn(), rpc: vi.fn(), admin: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/supabase-queries", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/account-context", () => ({ getActiveAccountId: mocks.budget }));
vi.mock("@/lib/admin", () => ({ requireAdmin: mocks.admin }));
vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("node:fs", async (real) => ({ ...await real<typeof import("node:fs")>(), readFileSync: mocks.read }));

const person = "00000000-0000-0000-0000-000000000010";
const batch = { device: "phone", tab: "00000000-0000-4000-8000-000000000001", version: "r-123-1-abcdef" };
const good = { event: "page_opened", ago: 0, page: "/new" };
let route: typeof import("@/app/api/usage/route");
let report: typeof import("@/app/api/admin/usage/route");
const send = (body: unknown) => route.POST(new Request("http://localhost/api/usage", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
const saved = () => mocks.rpc.mock.calls.flatMap(([, call]) => call.p_events);

beforeEach(async () => {
  vi.resetAllMocks();
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.auth.mockResolvedValue({ user: { id: person } });
  mocks.admin.mockResolvedValue({ user: { id: person } });
  mocks.budget.mockResolvedValue(1);
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  mocks.read.mockReturnValue(JSON.stringify({ pages: ["/new", "/new/budget/[id]"], sends: ["/api/transfers/envelopes"], words: ["Move money", "Quick actions"], parts: [["Edit ", ""]] }));
  route = await import("@/app/api/usage/route");
  report = await import("@/app/api/admin/usage/route");
});

describe("what can be saved", () => {
  it("saves what happened for the signed-in person in their open budget", async () => {
    const events = [good, { event: "tapped", ago: 5, page: "/new/budget/[id]", kind: "button", label: "Edit …", place: "Quick actions", item: 42 }, { event: "saved", ago: 1, page: "/new", target: "POST /api/transfers/envelopes", details: { status: 200, took: 80 } }];
    expect((await send({ ...batch, events })).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("record_usage", { p_user: person, p_budget: 1, p_device: "phone", p_tab: batch.tab, p_version: batch.version, p_events: events });
  });

  // Every place someone could try to put money, a name or a sentence. The page already
  // leaves these out. This is what happens when one is sent anyway.
  const words = ["42.50", "$42.50", "4250", "Groceries", "corner_market", "Corner Market", "Move money to Sam", "Edit Groceries", "move money", "sample@example.test", "/new/budget/42", "/new?q=Corner"];
  it.each(words)("never saves \"%s\" as a page, a label, a place or an address", async (word) => {
    const response = await send({ ...batch, events: [{ ...good, page: word, label: word, place: word, target: word }, { ...good, target: `POST ${word}` }, { ...good, target: `POST /api/${word}` }] });
    expect(response.status).toBe(200);
    expect(saved().map(({ page, label, place, target }) => [page, label, place, target])).toEqual([
      ["other", undefined, undefined, "other"],
      ["/new", undefined, undefined, expect.stringMatching(/^(POST )?other$/)],
      ["/new", undefined, undefined, "POST other"],
    ]);
  });

  const refused: [string, unknown][] = [
    ...["Groceries", "42.50", "tapped Corner Market", ""].flatMap((word): [string, unknown][] => [[`event "${word}"`, { ...good, event: word }], [`kind "${word}"`, { ...good, kind: word }], [`item "${word}"`, { ...good, item: word }]]),
    ...["amount", "balance", "merchant", "description", "name", "search", "note", "message", "url", "title", "value", "text", "user_id"].map((field): [string, unknown] => [`an extra "${field}"`, { ...good, [field]: "Corner Market" }]),
    ["words among the details", { ...good, details: { seconds: "Corner Market" } }],
    ["a detail that isn't on the list", { ...good, details: { amount: 4250 } }],
    ["an item with cents", { ...good, item: 42.5 }],
    ["a page that is a list", { ...good, page: ["/new"] }],
    ["a label that is an object", { ...good, label: { name: "Corner Market" } }],
    ["a very long label", { ...good, label: "x".repeat(81) }],
  ];
  it.each(refused)("refuses %s, and the whole request with it", async (_, event) => {
    expect((await send({ ...batch, events: [good, event] })).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("refuses extras beside the events, other devices, too many events and things it can't read", async () => {
    for (const body of [{ ...batch, events: [good], note: "Secret" }, { ...batch, device: "My phone", events: [good] }, { ...batch, version: "Corner Market", events: [good] }, { ...batch, tab: "Sam", events: [good] }, { ...batch, events: Array(151).fill(good) }, { ...batch, events: [] }, "Secret words", "null", []])
      expect((await send(body)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("still counts what happened when the word list is missing, with no words at all", async () => {
    mocks.read.mockImplementation(() => { throw new Error("no file"); });
    expect((await send({ ...batch, events: [{ ...good, label: "Move money" }] })).status).toBe(200);
    expect(saved()).toEqual([{ ...good, page: "other" }]);
  });

  it("answers plainly when someone is signed out, has no budget, or the database has trouble", async () => {
    mocks.auth.mockRejectedValueOnce(new Error("Unauthorized"));
    expect((await send({ ...batch, events: [good] })).status).toBe(401);
    mocks.budget.mockResolvedValueOnce(null);
    expect((await send({ ...batch, events: [good] })).status).toBe(409);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "relation does not exist" } });
    const failed = await send({ ...batch, events: [good] });
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("relation");
  });
});

describe("the admin page's numbers", () => {
  const ask = (query = "") => report.GET(new Request(`http://localhost/api/admin/usage${query}`));
  it("belongs to admins", async () => {
    mocks.admin.mockRejectedValueOnce(new Error("Unauthorized"));
    expect((await ask()).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("asks for totals, and for the reader's own envelopes only", async () => {
    mocks.rpc.mockImplementation(async (name: string) => ({ error: null, data: { usage_report: { people: 2 }, usage_who: { changes: [] }, usage_envelopes: [{ name: "Sample" }] }[name] }));
    expect(await (await ask("?days=90&zone=America/New_York&who=others")).json()).toEqual({ people: 2, changes: [], mine: [{ name: "Sample" }] });
    const scope = { p_days: 90, p_zone: "America/New_York", p_without: person };
    expect(mocks.rpc.mock.calls).toEqual([
      ["usage_report", { ...scope, p_names: { "POST /api/transfers/envelopes": "move_money" }, p_flows: expect.arrayContaining([expect.objectContaining({ key: "fund" })]) }],
      ["usage_who", scope], ["usage_envelopes", { p_user: person, p_budget: 1, p_days: 90 }],
    ]);
  });

  it("refuses other periods and made-up time zones, and explains trouble plainly", async () => {
    for (const query of ["?days=9999", "?zone=Nowhere/Land", "?who=someone"]) expect((await ask(query)).status).toBe(400);
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "secret detail" } });
    const failed = await ask();
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("secret detail");
  });
});
