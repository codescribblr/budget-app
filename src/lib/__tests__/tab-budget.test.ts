import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TAB_BUDGET_HEADER, UNAVAILABLE, followBudgetLink, inBudget, installTabBudget, setTabBudget, tabBudget } from "../tab-budget";

type Reply = { status?: number; body?: unknown };
/** One tab: its own storage, the shared cookie on the server, and what it sent. */
function tab(answer: (path: string, budget: string | null) => Reply = () => ({ body: {} }), page = "/new") {
  const sent: { path: string; budget: string | null; headers: Headers }[] = [];
  const location = { href: `https://app.test${page}`, pathname: page.split("?")[0], origin: "https://app.test", reload: vi.fn(), replace: vi.fn() };
  const confirm = vi.fn(() => false);
  const history = { state: null, back: vi.fn(), replaceState: vi.fn((_state: unknown, _title: string, to: string) => { location.href = `https://app.test${to}`; }) };
  const target = {
    location, history, confirm,
    fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      const budget = headers.get(TAB_BUDGET_HEADER);
      sent.push({ path: url.pathname, budget, headers });
      const reply = answer(url.pathname, budget);
      return Response.json(reply.body ?? {}, { status: reply.status ?? 200 });
    }),
  };
  installTabBudget(target as unknown as Window);
  return { target, sent, location, history, confirm, last: () => sent.at(-1)! };
}
const list = (activeAccountId: number | null, tabBudgetUnavailable = false): Reply => ({ body: { accounts: [], activeAccountId, tabBudgetUnavailable } });

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) });
  setTabBudget(null);
});
afterEach(() => vi.unstubAllGlobals());

describe("a tab's budget", () => {
  it("is the one the first answer opened, and goes on every later request", async () => {
    const { target, sent } = tab((path) => path === "/api/budget-accounts" ? list(1) : {});
    await target.fetch("/api/budget-accounts");
    await target.fetch("/api/accounts", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(sent.map((s) => s.budget)).toEqual([null, "1"]);
    expect(sent[1].headers.get("content-type")).toBe("application/json");
  });

  it("doesn't follow another tab that switched", async () => {
    setTabBudget(1);
    const { target, last } = tab(() => list(2));
    await target.fetch("/api/budget-accounts");
    await target.fetch("/api/accounts", { method: "POST" });
    expect(last().budget).toBe("1");
  });

  it("changes when this tab switches", async () => {
    setTabBudget(1);
    const { target } = tab(() => ({ body: { success: true, accountId: 2 } }));
    await target.fetch("/api/budget-accounts/switch", { method: "POST" });
    expect(tabBudget()).toBe("2");
  });

  it("leaves a half-finished import behind when it changes, and only then", async () => {
    setTabBudget(1);
    sessionStorage.setItem("importMapping", "{}");
    sessionStorage.setItem("parsedTransactions", "[]");
    setTabBudget(1);
    expect(sessionStorage.getItem("parsedTransactions")).toBe("[]");
    setTabBudget(2);
    expect(sessionStorage.getItem("importMapping")).toBeNull();
    expect(sessionStorage.getItem("parsedTransactions")).toBeNull();
  });

  it("stays when a switch is refused", async () => {
    setTabBudget(1);
    const { target } = tab(() => ({ status: 403, body: { error: "No" } }));
    await target.fetch("/api/budget-accounts/switch", { method: "POST" });
    expect(tabBudget()).toBe("1");
  });

  it("is let go when it can't be opened anymore, and the person picks another", async () => {
    setTabBudget(1);
    const { target, location } = tab(() => list(null, true));
    await target.fetch("/api/budget-accounts");
    expect(tabBudget()).toBeNull();
    expect(location.replace).toHaveBeenCalledExactlyOnceWith(UNAVAILABLE);
  });

  it("is let go in classic by loading the page again", async () => {
    setTabBudget(1);
    const { target, location } = tab(() => list(null, true), "/dashboard");
    await target.fetch("/api/budget-accounts");
    expect(tabBudget()).toBeNull();
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it("is checked when the page can't load its budget", async () => {
    setTabBudget(1);
    const { target, location } = tab((path) => path === "/api/budget-accounts" ? list(null, true) : { status: 403 });
    await target.fetch("/api/new/budget-snapshot?month=2026-01");
    await vi.waitFor(() => expect(location.replace).toHaveBeenCalledOnce());
  });

  it.each([
    ["/new/plan", null], ["/new/plan", 1], ["/new/setup", null],
  ])("takes somebody with no budgets left from %s to where they can start one", async (page, held) => {
    setTabBudget(held);
    const { target, location } = tab((path) => path === "/api/budget-accounts" ? list(null, held !== null) : { status: 403 }, page);
    await target.fetch("/api/new/budget-snapshot?month=2026-01");
    await vi.waitFor(() => expect(location.replace).toHaveBeenCalledExactlyOnceWith(UNAVAILABLE));
  });

  it.each([[UNAVAILABLE], ["/new/settings/account"], ["/new/settings/notifications"], ["/new/notifications"], ["/new/notifications/42"], ["/dashboard"]])("leaves somebody with no budgets left on %s", async (page) => {
    const { target, location } = tab(() => list(null), page);
    await target.fetch("/api/budget-accounts");
    expect(location.replace).not.toHaveBeenCalled();
    expect(location.reload).not.toHaveBeenCalled();
  });

  it("stays put when the list of budgets couldn't be loaded", async () => {
    setTabBudget(1);
    const { target, location } = tab(() => ({ status: 500, body: { error: "Down" } }));
    await target.fetch("/api/budget-accounts");
    expect(tabBudget()).toBe("1");
    expect(location.replace).not.toHaveBeenCalled();
  });

  it("opens the budget of an invitation that was just accepted", async () => {
    setTabBudget(1);
    const { target } = tab();
    await target.fetch("/api/invitations/abc/accept", { method: "POST" });
    expect(tabBudget()).toBeNull();
  });

  it("never leaves this site, and keeps the headers of a Request", async () => {
    setTabBudget(1);
    const { target, sent } = tab();
    await target.fetch("https://other.test/api/accounts");
    await target.fetch("/new/envelopes");
    await target.fetch(new Request("https://app.test/api/tags", { headers: { "x-own": "kept" } }));
    expect(sent.map((s) => s.budget)).toEqual([null, null, "1"]);
    expect(sent[2].headers.get("x-own")).toBe("kept");
  });
});

describe("a link that names a budget", () => {
  it("opens it before the page asks for anything, and remembers it on this device", async () => {
    setTabBudget(1);
    const { target, sent, location } = tab(undefined, "/new/subscriptions?view=all&budget=2#top");
    expect(tabBudget()).toBe("2");
    expect(location.href).toBe("https://app.test/new/subscriptions?view=all#top");
    expect(sent.map((s) => s.path)).toEqual(["/api/budget-accounts/switch"]);
    await target.fetch("/api/accounts");
    expect(sent.at(-1)!.budget).toBe("2");
  });

  it.each(["1 or 2", "", "-1", "abc", "99999999999999999999"])("ignores %j", (budget) => {
    setTabBudget(1);
    const { sent, location } = tab(undefined, `/new?budget=${encodeURIComponent(budget)}`);
    expect(tabBudget()).toBe("1");
    expect(sent).toEqual([]);
    expect(location.href).toBe("https://app.test/new");
  });

  it("loads the page again when it's followed inside the app from another budget", () => {
    setTabBudget(1);
    const { target, location, history } = tab();
    location.href = "https://app.test/new/budget?budget=2";
    followBudgetLink(target as unknown as Window);
    expect(location.replace).toHaveBeenCalledExactlyOnceWith("https://app.test/new/budget?budget=2");
    location.href = "https://app.test/new/budget?budget=1";
    followBudgetLink(target as unknown as Window);
    expect(location.replace).toHaveBeenCalledOnce();
    expect(history.replaceState).toHaveBeenLastCalledWith(null, "", "/new/budget");
  });

  it("asks before letting a half-finished import go", () => {
    setTabBudget(1);
    sessionStorage.setItem("importMapping", "{}");
    const { target, location, history, confirm } = tab();
    location.href = "https://app.test/new/budget?budget=2";
    followBudgetLink(target as unknown as Window);
    expect(history.back).toHaveBeenCalledOnce();
    expect(location.replace).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    followBudgetLink(target as unknown as Window);
    expect(location.replace).toHaveBeenCalledOnce();
  });

  it.each([
    ["/new/subscriptions", "/new/subscriptions?budget=3"],
    ["https://app.test/new/settings?connection=9", "https://app.test/new/settings?connection=9&budget=3"],
    ["/new?budget=1#x", "/new?budget=3#x"],
  ])("is made from %s", (link, expected) => expect(inBudget(link, 3)).toBe(expected));
});
