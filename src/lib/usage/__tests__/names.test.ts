import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { usageEnvelope, usageFeature, usageFeatures, usagePage, usagePages } from "../names";

const root = join(process.cwd(), "src/app/(dashboard)/new");

describe("the list of names", () => {
  it("uses only the shape the database accepts", () => {
    for (const name of [...usagePages, ...usageFeatures]) expect(name).toMatch(/^[a-z_]{2,30}$/);
  });

  it("knows every page in the new interface", () => {
    const unnamed = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => /(^|\/)page\.tsx$/.test(file))
      .map((file) => `/new/${file}`.replace(/\/page\.tsx$/, "").replace(/\[[^\]]+\]/g, "123"))
      .filter((path) => path !== "/new/loading-preview" && ["other", "classic"].includes(usagePage(path)));
    expect(unnamed, "Give new pages a name in src/lib/usage/names.ts").toEqual([]);
  });

  it("turns an address into a name and leaves the rest behind", () => {
    expect(usagePage("/new")).toBe("home");
    expect(usagePage("/new/budget/42/")).toBe("envelope");
    expect(usagePage("/new/imports/Sample%20Bank%20July.csv")).toBe("import_review");
    expect(usagePage("/new/something-nobody-named")).toBe("other");
    expect(usagePage("/transactions")).toBe("classic");
    expect(usagePage("/newsletter")).toBe("classic");
    // The new look links to these too, so they say nothing about which one someone uses.
    expect(usagePage("/help/features/imports")).toBe("help");
    expect(usagePage("/notifications")).toBe("notifications");
  });

  it("finds the envelope on its own page and in the panel over a list, and nowhere else", () => {
    expect(usageEnvelope("/new/budget/42", "")).toBe(42);
    expect(usageEnvelope("/new/budget", "tab=transfer&envelope=7")).toBe(7);
    expect(usageEnvelope("/new", "envelope=7")).toBe(7);
    for (const [path, search] of [["/new/budget", ""], ["/new/budget", "envelope=Groceries"], ["/new/budget", "envelope=12.50"], ["/new/budget/manage", "envelope=7"], ["/new/transactions", "envelope=7"], ["/new/accounts/42", ""], ["/categories/42", ""]])
      expect(usageEnvelope(path, search), `${path}?${search}`).toBeNull();
  });

  it("names a tool from where a save went", () => {
    for (const [method, url, feature] of [
      ["POST", "/api/transfers/envelopes", "move_money"],
      ["POST", "/api/allocations/batch", "fund_envelopes"],
      ["PATCH", "/api/categories/7", "edit_envelope"],
      ["POST", "/api/transactions", "add_transaction"],
      ["DELETE", "/api/transactions/7", "edit_transaction"],
      ["POST", "/api/transactions/duplicate-review?budgetId=1", "review_duplicates"],
      ["PATCH", "/api/credit-cards/7", "edit_account"],
      ["POST", "/api/non-cash-assets/7/rentcast/sync", "edit_investment"],
      ["POST", "/api/goals", "edit_goal"],
      ["POST", "/api/new/subscriptions", "edit_subscriptions"],
    ]) expect(usageFeature(url, method), `${method} ${url}`).toBe(feature);
    for (const url of ["/api/checkins", "/api/interface-feedback", "/api/usage", "/api/setup", "/api/new/budget-snapshot?today=2026-12-27"]) expect(usageFeature(url, "POST")).toBeNull();
  });
});
