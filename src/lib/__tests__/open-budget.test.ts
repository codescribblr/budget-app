import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasUnsavedChanges, registerUnsavedChanges } from "../deployment/unsaved-changes";
import { openBudget, sameSection } from "../open-budget";

describe("the same section in another budget", () => {
  it.each([
    ["/new", "/new"], ["/new/plan", "/new/plan"], ["/new/budget/manage", "/new/budget/manage"], ["/new/settings/features", "/new/settings/features"],
    ["/new/budget/12", "/new/budget"], ["/new/loans/4", "/new/loans"], ["/new/credit-cards/4", "/new/accounts"], ["/new/subscriptions/alerts/7", "/new/subscriptions/alerts"],
    ["/new/subscriptions/0b0e1c2d-1111-4222-8333-444455556666", "/new/subscriptions"], ["/new/imports/preview", "/new/imports"], ["/new/assistant/reports/2", "/new/assistant"],
    ["/new/unavailable", "/new"], ["/new/setup", "/new"], ["/notifications/3", "/new"],
  ])("%s goes to %s", (from, to) => expect(sameSection(from)).toBe(to));
});

describe("opening another budget", () => {
  const location = { pathname: "/new/budget/12", assign: vi.fn() }, confirm = vi.fn();
  const fetched = vi.fn();
  let ok = true;
  beforeEach(() => {
    ok = true;
    vi.clearAllMocks();
    fetched.mockImplementation(async () => new Response("{}", { status: ok ? 200 : 403 }));
    vi.stubGlobal("window", { location, confirm });
    vi.stubGlobal("fetch", fetched);
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("switches, then loads the page again", async () => {
    void openBudget(2);
    await vi.waitFor(() => expect(location.assign).toHaveBeenCalledExactlyOnceWith("/new/budget"));
    expect(JSON.parse(fetched.mock.calls[0][1].body)).toEqual({ accountId: 2 });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks before letting unsaved work go, and changes nothing when the person stays", async () => {
    const saved = registerUnsavedChanges();
    confirm.mockReturnValue(false);
    expect(await openBudget(2)).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
    expect(hasUnsavedChanges()).toBe(true);
    confirm.mockReturnValue(true);
    void openBudget(2);
    await vi.waitFor(() => expect(location.assign).toHaveBeenCalledOnce());
    // The browser would ask a second time if this were still set.
    expect(hasUnsavedChanges()).toBe(false);
    saved();
  });

  it("asks before letting a half-finished import go", async () => {
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => key === "importMapping" ? "{}" : null, setItem: () => {}, removeItem: () => {} });
    confirm.mockReturnValue(false);
    expect(await openBudget(2)).toBe(false);
    expect(confirm.mock.calls[0][0]).toContain("importing a file");
  });

  it("stays put when the switch is refused", async () => {
    ok = false;
    await expect(openBudget(2)).rejects.toThrow("couldn’t open that budget");
    expect(location.assign).not.toHaveBeenCalled();
  });
});
