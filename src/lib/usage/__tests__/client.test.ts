import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usageBatch } from "../events";

const send = vi.fn();
const app = {
  pages: ["/new", "/new/plan", "/new/transactions", "/new/budget", "/new/budget/[id]", "/dashboard"],
  sends: ["/api/transactions/[id]", "/api/goals/[id]", "/api/transfers/envelopes"],
  words: ["Move money", "Quick actions"], parts: [["Edit ", ""]],
};
let place = { pathname: "/new", search: "", href: "http://localhost/new", origin: "http://localhost" };
let small = false;
const listeners = new Map<string, () => void>();
const page = { hidden: false, documentElement: { classList: { contains: () => false } }, addEventListener: (name: string, act: () => void) => listeners.set(name, act), removeEventListener: (name: string) => listeners.delete(name) };

const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
let usage: (init: RequestInit) => unknown;
const batches = () => send.mock.calls.filter(([url]) => url === "/api/usage").map(([, init]) => JSON.parse(init.body));
const events = () => batches().flatMap((batch) => batch.events);
const brief = () => events().map(({ event, page: where, item }) => [event, where, item].filter(Boolean).join(" "));

/** Starts over with the word list already loaded, as it is moments after the first page. */
async function fresh() {
  vi.resetModules();
  const client = await import("../client"), watch = await import("../watch");
  return { ...client, ...watch };
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime("2026-12-27T12:00:00Z");
  usage = () => reply({ saved: true });
  send.mockReset().mockImplementation(async (url: string, init: RequestInit) => url.startsWith("/app-words.json") ? reply(app) : url === "/api/usage" ? usage(init) : reply({ ok: true }));
  place = { ...place, pathname: "/new", search: "" };
  small = false; page.hidden = false; listeners.clear();
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { get location() { return place; }, innerWidth: 390, innerHeight: 844, fetch: send, matchMedia: () => ({ matches: small }), addEventListener: vi.fn(), removeEventListener: vi.fn() });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("recording use", () => {
  it("waits, then sends what happened together, in the shape the server accepts", async () => {
    const { notePage, note } = await fresh();
    small = true;
    notePage("/new", "");
    await wait(3_000);
    notePage("/new/budget/42", "tab=activity");
    note({ event: "tapped", kind: "button", texts: ["Move money"], places: [["Quick actions"]] });
    expect(batches()).toHaveLength(0);
    await wait(10_000);
    const [batch] = batches();
    expect(send.mock.calls.find(([url]) => url === "/api/usage")![1]).toMatchObject({ method: "POST", keepalive: true, priority: "low" });
    expect(usageBatch.safeParse(batch).error).toBeUndefined();
    expect(batch).toMatchObject({ device: "phone", events: [
      { event: "page_opened", page: "/new", ago: 10_000, details: { width: 390, height: 844 } },
      { event: "page_left", page: "/new", ago: 7_000, details: { seconds: 3 } },
      { event: "page_opened", page: "/new/budget/[id]", item: 42 },
      { event: "tapped", page: "/new/budget/[id]", kind: "button", label: "Move money", place: "Quick actions", item: 42 },
    ] });
  });

  it("never sends what was in an address, a button or a save", async () => {
    const { notePage, note, sendUsage } = await fresh();
    notePage("/new/transactions", "search=Corner+Market&min=42.50&amount=4250&merchantId=12.50");
    note({ event: "tapped", kind: "button", texts: ["Edit Corner Market", "$42.50"], places: [["Groceries", "$918.27 left"]] });
    note({ event: "tapped", kind: "link", texts: ["Trip to Rome"], to: { address: "/new/budget/7" } });
    note({ event: "saved", to: { method: "PATCH", address: "/api/goals/Trip%20to%20Rome" }, details: { status: 200, took: 12 } });
    note({ event: "saved", to: { method: "POST", address: "/api/something/Birthday" }, details: { status: 200, took: 12 } });
    await wait(10_000);
    sendUsage();
    const sent = JSON.stringify(events());
    expect(events()).toMatchObject([
      { event: "page_opened", page: "/new/transactions" },
      { event: "tapped", label: "Edit …" },
      { event: "tapped", target: "/new/budget/[id]", item: 7 },
      { event: "saved", target: "PATCH /api/goals/[id]" },
      { event: "saved", target: "POST other" },
    ]);
    expect(events()[2]).not.toHaveProperty("label");
    expect(sent).not.toMatch(/Corner|Groceries|Rome|Birthday|42\.50|4250|918/);
  });

  it("counts a page once while filters change, and an envelope again when it's reopened", async () => {
    const { notePage } = await fresh();
    for (const search of ["", "q=a", "envelope=7&tab=adjust", "envelope=7&tab=activity", "", "envelope=7", "envelope=8"]) notePage("/new/budget", search);
    await wait(10_000);
    expect(events().filter(({ event }) => event !== "page_left").map(({ event, kind, item }) => [event, kind, item].filter(Boolean).join(" ")))
      .toEqual(["page_opened", "item_opened envelope 7", "item_opened envelope 7", "item_opened envelope 8"]);
  });

  it("times only what was on screen, and counts a much later return as a new visit", async () => {
    const { notePage, noteScroll, watchVisibility } = await fresh();
    const stop = watchVisibility(), change = () => listeners.get("visibilitychange")!();
    notePage("/new", "");
    await wait(20_000);
    noteScroll(61.4); noteScroll(30);
    page.hidden = true; change();
    await wait(10 * 60_000);
    page.hidden = false; change();
    await wait(5_000);
    page.hidden = true; change();
    await wait(31 * 60_000);
    page.hidden = false; change();
    await wait(10_000);
    expect(brief()).toEqual(["page_opened /new", "page_left /new", "page_returned /new", "page_left /new", "page_opened /new"]);
    expect(events().filter(({ event }) => event === "page_left").map(({ details }) => details)).toEqual([{ seconds: 20, scrolled: 61 }, { seconds: 5, scrolled: 61 }]);
    stop();
    expect(listeners.size).toBe(0);
  });

  it("starts over when someone leaves the app or signs out, and not when React puts the tracker straight back", async () => {
    const { notePage, watchVisibility } = await fresh();
    notePage("/new", "");
    watchVisibility()();
    const leave = watchVisibility();
    notePage("/new", "");
    await wait(10_000);
    expect(brief()).toEqual(["page_opened /new"]);
    leave();
    await wait(1);
    notePage("/new", "");
    await wait(10_000);
    expect(brief()).toEqual(["page_opened /new", "page_left /new", "page_opened /new"]);
    expect(batches()[0].tab).toBe(batches()[1].tab);
    expect(batches()[2].tab).not.toBe(batches()[0].tab);
  });
});

describe("watching saves", () => {
  it("keeps delayed responses on the page that started the request", async () => {
    const { notePage, watchRequests } = await fresh();
    notePage("/new/budget", "");
    const stop = watchRequests();
    send.mockResolvedValueOnce(reply({}, 503));
    const response = window.fetch("/api/goals/9", { method: "PATCH" });
    notePage("/new/plan", "");
    await response;
    stop();
    await wait(10_000);
    expect(events().find(({ event }) => event === "failed")).toMatchObject({
      page: "/new/budget", target: "PATCH /api/goals/[id]", details: { status: 503 },
    });
  });

  it("notes where each one went and if it worked, and reads that matter only when they fail", async () => {
    const { notePage, watchRequests } = await fresh();
    notePage("/new/budget", "");
    send.mockImplementation(async (url: string) => {
      if (url.startsWith("/app-words.json")) return reply(app);
      if (url === "/api/goals/9") throw new TypeError("Failed to fetch");
      if (url === "/api/goals/8") throw Object.assign(new Error("left"), { name: "AbortError" });
      return reply({ secret: "Corner Market" }, url === "/api/transactions/5" ? 500 : 200);
    });
    const stop = watchRequests();
    await window.fetch("/api/transfers/envelopes", { method: "post", body: "{\"amount\":42.5}" });
    await window.fetch("/api/transactions/6?note=Birthday");
    await window.fetch("/api/transactions/5");
    await window.fetch("/api/goals/9", { method: "DELETE" }).catch(() => {});
    await window.fetch("/api/goals/8").catch(() => {});
    await window.fetch("https://elsewhere.example/api/goals/1", { method: "POST" });
    await window.fetch("/api/version", { method: "POST" });
    stop();
    expect(window.fetch).toBe(send);
    await wait(10_000);
    expect(events().slice(1)).toMatchObject([
      { event: "saved", target: "POST /api/transfers/envelopes", details: { status: 200 } },
      { event: "failed", target: "GET /api/transactions/[id]", item: 5, details: { status: 500 } },
      { event: "failed", target: "DELETE /api/goals/[id]", item: 9, details: { status: 0 } },
    ]);
    expect(JSON.stringify(events())).not.toMatch(/Birthday|Corner|42\.5/);
  });

  it("hands the app the very same answer and the very same error", async () => {
    const { watchRequests } = await fresh();
    const answer = Promise.resolve(reply({}) as unknown as Response), trouble = new TypeError("Failed to fetch");
    watchRequests();
    send.mockImplementationOnce(() => answer);
    expect(window.fetch("/api/transfers/envelopes", { method: "POST" })).toBe(answer);
    send.mockImplementationOnce(() => Promise.reject(trouble));
    await expect(window.fetch("/api/transfers/envelopes", { method: "POST" })).rejects.toBe(trouble);
    // Even an address that can't be read reaches the real one untouched.
    await window.fetch("http://[", { method: "POST" });
    expect(send).toHaveBeenLastCalledWith("http://[", { method: "POST" });
  });

  it("steps aside when something else has added itself since", async () => {
    const { watchRequests } = await fresh();
    const stop = watchRequests(), later = vi.fn();
    window.fetch = later;
    stop();
    expect(window.fetch).toBe(later);
  });
});

describe("staying out of the way", () => {
  it("tries once more when sending fails, then lets go, without complaining", async () => {
    const complain = vi.spyOn(console, "error"), { notePage } = await fresh();
    for (const failure of [() => { throw new Error("offline"); }, () => reply(null, 500)]) {
      usage = failure;
      const before = batches().length;
      notePage(`/new/budget/${before + 1}`, "");
      await wait(10 * 60_000);
      expect(batches()).toHaveLength(before + 2);
    }
    usage = () => reply(null, 400);
    const before = batches().length;
    notePage("/new/plan", "");
    await wait(10 * 60_000);
    expect(batches()).toHaveLength(before + 1);
    expect(complain).not.toHaveBeenCalled();
    complain.mockRestore();
  });

  it("holds on for a while when the word list won't load, and never sends without it", async () => {
    const { notePage } = await fresh();
    let working = false;
    send.mockImplementation(async (url: string) => url.startsWith("/app-words.json") ? (working ? reply(app) : reply(null, 503)) : reply({ saved: true }));
    notePage("/new", "");
    await wait(60_000);
    expect(batches()).toHaveLength(0);
    working = true;
    await wait(20_000);
    expect(brief()).toEqual(["page_opened /new"]);
  });

  it("never throws, even where there's no browser", async () => {
    const { notePage, sendUsage, watchUse } = await fresh();
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("document", undefined);
    expect(() => { notePage("/new", ""); sendUsage(); watchUse()(); }).not.toThrow();
  });

  it("keeps a limit on how much can wait, and sends it in pieces", async () => {
    const { notePage, note } = await fresh();
    notePage("/new", "");
    for (let tap = 0; tap < 1_000; tap++) note({ event: "tapped", kind: "button" });
    await wait(11_000);
    expect(batches().map((batch) => batch.events.length)).toEqual([150, 150, 100]);
  });
});
