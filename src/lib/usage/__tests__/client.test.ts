import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();
let place = { pathname: "/new", search: "" };
let small = false;
const listeners = new Map<string, () => void>();
const page = { hidden: false, addEventListener: (name: string, act: () => void) => listeners.set(name, act), removeEventListener: (name: string) => listeners.delete(name) };

const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });
const events = () => send.mock.calls.flatMap(([, init]) => JSON.parse(init.body).events);

async function fresh() {
  vi.resetModules();
  return import("../client");
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime("2026-12-27T12:00:00Z");
  send.mockReset().mockResolvedValue(reply({ on: true }));
  place = { pathname: "/new", search: "" };
  small = false; page.hidden = false; listeners.clear();
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { get location() { return place; }, matchMedia: () => ({ matches: small }), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("recording use", () => {
  it("waits, then sends what happened together", async () => {
    const { notePage, noteFeature } = await fresh();
    small = true;
    notePage("/new", "");
    notePage("/new/budget/42", "tab=activity");
    place.pathname = "/new/budget/42";
    noteFeature("move_money");
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(4_000);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe("/api/usage");
    expect(init).toMatchObject({ method: "POST", keepalive: true, priority: "low" });
    expect(JSON.parse(init.body)).toEqual({ device: "phone", events: [
      { event: "page_opened", page: "home" },
      { event: "page_opened", page: "envelope" },
      { event: "envelope_opened", page: "envelope", envelope: 42 },
      { event: "feature_used", page: "envelope", feature: "move_money" },
    ] });
  });

  it("starts over when someone leaves the app or signs out", async () => {
    const { notePage, usageTurned, watchVisibility } = await fresh();
    notePage("/new", "");
    watchVisibility()();
    vi.advanceTimersByTime(1);
    expect(events()).toHaveLength(1); // What was waiting goes out under the person who did it.
    notePage("/new", "");
    const leave = watchVisibility();
    vi.advanceTimersByTime(4_000);
    expect(events()).toHaveLength(2);
    // One person turned it off. The next one in the same tab starts from their own choice.
    usageTurned(false);
    leave();
    vi.advanceTimersByTime(1);
    notePage("/new", "");
    vi.advanceTimersByTime(4_000);
    expect(events()).toHaveLength(3);
  });

  it("doesn't count React putting the tracker straight back as leaving", async () => {
    const { notePage, watchVisibility } = await fresh();
    notePage("/new", "");
    watchVisibility()();
    notePage("/new", "");
    watchVisibility();
    vi.advanceTimersByTime(4_000);
    expect(events()).toEqual([{ event: "page_opened", page: "home" }]);
  });

  it("never sends what was in an address or a save", async () => {
    const { notePage, noteSave, sendUsage } = await fresh();
    notePage("/new/transactions", "search=Corner+Market&min=42.50");
    place.pathname = "/new/transactions";
    noteSave("/api/transactions/918273?note=Birthday+gift&amount=42.50", "PATCH");
    noteSave("/api/goals/Trip%20to%20Rome", "PATCH");
    sendUsage();
    const body = send.mock.calls[0][1].body;
    expect(JSON.parse(body).events).toEqual([
      { event: "page_opened", page: "transactions" },
      { event: "feature_used", page: "transactions", feature: "edit_transaction" },
      { event: "feature_used", page: "transactions", feature: "edit_goal" },
    ]);
    expect(body).not.toMatch(/\d|Corner|Birthday|Rome/);
  });

  it("counts a page once while filters and tabs change, and an envelope again when it's reopened", async () => {
    const { notePage, sendUsage } = await fresh();
    for (const search of ["", "q=a", "envelope=7&tab=adjust", "envelope=7&tab=activity", "", "envelope=7", "envelope=8"]) notePage("/new/budget", search);
    sendUsage();
    expect(events().map((item) => item.envelope ?? item.page)).toEqual(["envelopes", 7, 7, 8]);
  });

  it("notes classic once, and none of its tools", async () => {
    const { notePage, noteFeature, sendUsage } = await fresh();
    for (const path of ["/dashboard", "/transactions", "/categories/42"]) notePage(path, "");
    place.pathname = "/imports";
    noteFeature("choose_import_file");
    notePage("/new", "");
    sendUsage();
    expect(events()).toEqual([{ event: "page_opened", page: "classic" }, { event: "page_opened", page: "home" }]);
  });

  it("counts a burst of saves as one use", async () => {
    const { noteFeature, sendUsage } = await fresh();
    for (let save = 0; save < 5; save++) { noteFeature("edit_envelope"); vi.advanceTimersByTime(1_000); }
    vi.advanceTimersByTime(3_000);
    noteFeature("edit_envelope");
    sendUsage();
    expect(events()).toHaveLength(2);
  });

  it("sends when the page is hidden, and counts a much later return as a new visit", async () => {
    const { notePage, watchVisibility } = await fresh();
    const stop = watchVisibility(), change = () => listeners.get("visibilitychange")!();
    notePage("/new", "");
    page.hidden = true; change();
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10 * 60_000); page.hidden = false; change();
    page.hidden = true; change();
    vi.advanceTimersByTime(31 * 60_000); page.hidden = false; change();
    vi.advanceTimersByTime(4_000);
    expect(events()).toEqual([{ event: "page_opened", page: "home" }, { event: "page_opened", page: "home" }]);
    stop();
    expect(listeners.size).toBe(0);
  });
});

describe("staying out of the way", () => {
  it("drops events when sending fails, without retrying or complaining", async () => {
    const complain = vi.spyOn(console, "error");
    const { notePage, sendUsage } = await fresh();
    for (const failure of [() => send.mockRejectedValueOnce(new Error("offline")), () => send.mockResolvedValueOnce(reply(null, false)), () => send.mockResolvedValueOnce({ ok: true, json: async () => { throw new Error("not JSON"); } }), () => send.mockImplementationOnce(() => { throw new Error("blocked"); })]) {
      failure();
      const before = send.mock.calls.length;
      notePage(`/new/budget/${before + 1}`, "");
      expect(() => sendUsage()).not.toThrow();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(send).toHaveBeenCalledTimes(before + 1);
    }
    expect(complain).not.toHaveBeenCalled();
    complain.mockRestore();
  });

  it("never throws, even where there's no browser", async () => {
    const { notePage, noteFeature, noteSave, sendUsage } = await fresh();
    vi.stubGlobal("window", undefined);
    expect(() => { noteFeature("move_money"); noteSave("/api/transactions", "POST"); notePage("/new", ""); sendUsage(); }).not.toThrow();
  });

  it("stops for good once the server says it's off, and when Settings turns it off", async () => {
    const { notePage, sendUsage, usageTurned } = await fresh();
    send.mockResolvedValueOnce(reply({ on: false }));
    notePage("/new", ""); sendUsage();
    await vi.advanceTimersByTimeAsync(0);
    notePage("/new/plan", ""); sendUsage();
    expect(send).toHaveBeenCalledTimes(1);
    usageTurned(true);
    notePage("/new/income", "");
    usageTurned(false);
    vi.advanceTimersByTime(10_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps a limit on how much can wait", async () => {
    const { notePage, sendUsage } = await fresh();
    for (let id = 1; id < 200; id++) notePage(`/new/budget/${id}`, "");
    sendUsage();
    expect(events()).toHaveLength(40);
  });

  it("never holds up or fails a real save", async () => {
    vi.resetModules();
    const { budgetRequest } = await import("@/lib/budget-request");
    send.mockImplementation(async (url: string) => {
      if (url === "/api/usage") throw new Error("offline");
      return reply({ saved: true });
    });
    place.pathname = "/new/budget";
    await expect(budgetRequest("/api/transfers/envelopes", { amount: 42.5 })).resolves.toEqual({ saved: true });
    expect(send.mock.calls.map(([url]) => url)).toEqual(["/api/transfers/envelopes"]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(JSON.parse(send.mock.calls[1][1].body).events).toEqual([{ event: "feature_used", page: "envelopes", feature: "move_money" }]);
  });
});
