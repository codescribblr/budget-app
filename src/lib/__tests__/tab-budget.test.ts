import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TAB_BUDGET_HEADER, installTabBudget, setTabBudget, tabBudget } from "../tab-budget";

type Reply = { status?: number; body?: unknown };
/** One tab: its own storage, the shared cookie on the server, and what it sent. */
function tab(answer: (path: string, budget: string | null) => Reply = () => ({ body: {} })) {
  const sent: { path: string; budget: string | null; headers: Headers }[] = [];
  const location = { href: "https://app.test/new", origin: "https://app.test", reload: vi.fn() };
  const target = {
    location,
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
  return { target, sent, location, last: () => sent.at(-1)! };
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

  it("is let go, and the page reloads, when it can't be opened any more", async () => {
    setTabBudget(1);
    const { target, location } = tab(() => list(null, true));
    await target.fetch("/api/budget-accounts");
    expect(tabBudget()).toBeNull();
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it("is checked when the page can't load its budget", async () => {
    setTabBudget(1);
    const { target, location } = tab((path) => path === "/api/budget-accounts" ? list(null, true) : { status: 403 });
    await target.fetch("/api/new/budget-snapshot?month=2026-01");
    await vi.waitFor(() => expect(location.reload).toHaveBeenCalledOnce());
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
