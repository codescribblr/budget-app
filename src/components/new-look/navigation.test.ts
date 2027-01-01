import { describe, expect, it } from "vitest";
import { findDestination, navigation, navigationGroups } from "./navigation";

const label = (pathname: string, links = navigation) => findDestination(links, pathname)?.label;

describe("the main menu", () => {
  it("starts with Home on its own, and names every other group", () => {
    const [first, ...rest] = navigationGroups;
    expect([first.label, first.links.map(({ href }) => href)]).toEqual([undefined, ["/new"]]);
    expect(rest.every(({ label, links }) => label && links.length)).toBe(true);
  });
  it("never repeats a page, a name or an icon", () => {
    for (const key of ["href", "label", "icon"] as const) expect(new Set(navigation.map((link) => link[key])).size).toBe(navigation.length);
  });
  it.each([
    ["/new", "Home"], ["/new/budget/12", "Envelopes"], ["/new/budget/manage", "Envelopes"], ["/new/transactions/duplicates", "Transactions"],
    ["/new/imports/a-batch", "Import & review"], ["/new/subscriptions/alerts/4", "Subscriptions"],
    ["/new/accounts/3", "Accounts"], ["/new/credit-cards/3", "Accounts"], ["/new/pending-checks", "Accounts"],
    ["/new/loans/3", "Loans"], ["/new/investments/3", "Investments & assets"],
    ["/new/retirement", "Retirement"], ["/new/reports", "Reports"], ["/new/reports/net-worth", "Net worth"], ["/new/tags/3", "Tags"], ["/new/tags/rules", "Tags"], ["/new/assistant/reports/9", "Assistant"],
  ])("knows %s belongs to %s", (pathname, expected) => expect(label(pathname)).toBe(expected));
  it("doesn't guess for a page that isn't in the menu", () => {
    for (const pathname of ["/new/notifications", "/new/settings/profile", "/new/budgets", "/newer"]) expect(label(pathname)).toBeUndefined();
  });
  it("falls back to Reports when Net worth is turned off", () => {
    expect(label("/new/reports/net-worth", navigation.filter(({ needs }) => !needs))).toBe("Reports");
  });
});
