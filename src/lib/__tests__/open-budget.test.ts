import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasUnsavedChanges, registerUnsavedChanges } from "../deployment/unsaved-changes";
import { openBudget, sameSection } from "../open-budget";

const cover = vi.hoisted(() => ({ message: null as string | null }));
vi.mock("../page-cover", () => ({ coverPage: (message: string) => { cover.message = message; return () => { cover.message = null; }; } }));
const rentals = { accountId: 2, accountName: "Rentals" };

describe("the same section in another budget", () => {
  it.each([
    ["/new", "/new"], ["/new/plan", "/new/plan"], ["/new/budget/manage", "/new/budget/manage"], ["/new/settings/features", "/new/settings/features"],
    ["/new/budget/12", "/new/budget"], ["/new/loans/4", "/new/loans"], ["/new/credit-cards/4", "/new/accounts"], ["/new/subscriptions/alerts/7", "/new/subscriptions/alerts"],
    ["/new/subscriptions/0b0e1c2d-1111-4222-8333-444455556666", "/new/subscriptions"], ["/new/imports/preview", "/new/imports"], ["/new/assistant/reports/2", "/new/assistant"],
    ["/new/settings/account/move", "/new/settings/account/move"], ["/new/settings/account/move/0b0e1c2d-1111-4222-8333-444455556666", "/new/settings/account/move/0b0e1c2d-1111-4222-8333-444455556666"],
    ["/new/unavailable", "/new"], ["/new/setup", "/new"], ["/notifications/3", "/new"],
    ["/admin", "/new"], ["/admin/users/123", "/new"], ["/admin/settings", "/new"],
  ])("%s goes to %s", (from, to) => expect(sameSection(from)).toBe(to));
});

describe("opening another budget", () => {
  const location = { pathname: "/new/budget/12", assign: vi.fn() }, confirm = vi.fn();
  const fetched = vi.fn();
  let ok = true;
  beforeEach(() => {
    ok = true;
    cover.message = null;
    vi.clearAllMocks();
    fetched.mockImplementation(async () => new Response("{}", { status: ok ? 200 : 403 }));
    vi.stubGlobal("window", { location, confirm, addEventListener: () => {} });
    vi.stubGlobal("fetch", fetched);
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("switches, then loads the page again", async () => {
    void openBudget(rentals);
    await vi.waitFor(() => expect(location.assign).toHaveBeenCalledExactlyOnceWith("/new/budget"));
    expect(JSON.parse(fetched.mock.calls[0][1].body)).toEqual({ accountId: 2 });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks before letting unsaved work go, and changes nothing when the person stays", async () => {
    const saved = registerUnsavedChanges();
    confirm.mockReturnValue(false);
    expect(await openBudget(rentals)).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
    expect(cover.message).toBeNull();
    expect(hasUnsavedChanges()).toBe(true);
    confirm.mockReturnValue(true);
    void openBudget(rentals);
    await vi.waitFor(() => expect(location.assign).toHaveBeenCalledOnce());
    // The browser would ask a second time if this were still set.
    expect(hasUnsavedChanges()).toBe(false);
    saved();
  });

  it("asks before letting a half-finished import go", async () => {
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => key === "importMapping" ? "{}" : null, setItem: () => {}, removeItem: () => {} });
    confirm.mockReturnValue(false);
    expect(await openBudget(rentals)).toBe(false);
    expect(confirm.mock.calls[0][0]).toContain("importing a file");
  });

  it("covers the page from before the switch is asked for until the new page is here", async () => {
    const seen: (string | null)[] = [];
    fetched.mockImplementation(async () => { seen.push(cover.message); return new Response("{}"); });
    void openBudget(rentals);
    await vi.waitFor(() => expect(location.assign).toHaveBeenCalledOnce());
    expect([...seen, cover.message]).toEqual(["Opening Rentals…", "Opening Rentals…"]);
  });

  it("stays put, with the page usable again, when the switch is refused or never answers", async () => {
    ok = false;
    await expect(openBudget(rentals)).rejects.toThrow("couldn’t open that budget");
    expect(cover.message).toBeNull();
    fetched.mockRejectedValue(new DOMException("Too slow", "TimeoutError"));
    await expect(openBudget(rentals)).rejects.toThrow("couldn’t open that budget");
    expect(cover.message).toBeNull();
    expect(location.assign).not.toHaveBeenCalled();
  });
});
