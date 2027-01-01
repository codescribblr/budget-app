import { describe, expect, it } from "vitest";
import { currentInterfacePath, interfaceRoute } from "../new-look";
import { alertLink, notificationActionHref } from "../notification-utils";

describe("notification navigation", () => {
  it.each(["/notifications", "/notifications?filter=archived&page=2", "/notifications/123#message"])(
    "keeps the matching page and its context when switching from %s",
    (path) => {
      expect(interfaceRoute(path, "new")).toBe("/new" + path);
      expect(interfaceRoute("/new" + path, "classic")).toBe(path);
      expect(currentInterfacePath(path, true)).toBe("/new" + path);
      expect(currentInterfacePath(path, false)).toBe(path);
    },
  );
  it.each(["/notifications-admin", "/admin/notifications", "/api/notifications", "/new/notifications/42"])(
    "leaves %s alone",
    (path) => expect(currentInterfacePath(path, true)).toBe(path),
  );
});

describe("related actions in the new inbox", () => {
  const origin = "https://jarback.com";
  const link = (action_url: string | null, budget_account_id: number | null = 12) =>
    notificationActionHref({ action_url, budget_account_id }, origin);

  it.each([
    ["/transactions?filter=pending#results", "/new/transactions?filter=pending&budget=12#results"],
    ["/categories/7", "/new/budget/7?budget=12"],
    ["/goals/8?goal=9", "/new/goals?goal=8&budget=12"],
    ["/income-buffer", "/new/goals?budget=12#income-buffer"],
    ["/dashboard", "/new?budget=12"],
    [origin + "/accounts", "/new/accounts?budget=12"],
    ["/accounts/7?budget=3", "/new/accounts/7?budget=12"],
    ["/settings/subscription", "/new/settings/subscription?budget=12"],
    [origin + "/settings/automatic-imports?connection=abc#plaid", "/new/settings/automatic-imports?connection=abc&budget=12#plaid"],
    ["/recurring-transactions", "/new/subscriptions?budget=12"],
    ["/recurring-transactions/7", "/new/subscriptions?budget=12"],
    ["/new/subscriptions?budget=12", "/new/subscriptions?budget=12"],
  ])("opens %s in the right budget", (path, expected) => expect(link(path)).toBe(expected));

  it("keeps admin and external actions at their destination, without sharing a budget with another site", () => {
    const admin = "/admin/interface-feedback?feedback=abc";
    const external = "https://outside.example/accounts?ref=abc#info";
    expect(link(admin, null)).toBe(admin);
    expect(link(external)).toBe(external);
  });

  it.each([null, "", "/notifications", "/notifications/42?budget=1", origin + "/new/notifications/42#title",
    "javascript:alert(1)", "data:text/plain,hello", "//outside.example", "/\\outside.example",
    origin + "//outside.example", "https://user:pass@outside.example", "https://["])(
    "omits unsafe or circular links (%s)",
    (path) => expect(link(path)).toBeUndefined(),
  );

  it("leaves outbound delivery links independent of the reader's interface", () => {
    expect(alertLink({ action_url: origin + "/accounts#balance", budget_account_id: 12 }))
      .toBe(origin + "/accounts?budget=12#balance");
  });
});
