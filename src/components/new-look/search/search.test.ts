import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { helpArticle } from "@/lib/help/articles";
import { hasTool, navigation } from "../navigation";
import { actionEntry, classicEntry, classicPages, helpEntries, morePages, pageEntry, quickActions, settingEntries, tourAction, type SearchEntry } from "./catalog";
import { findEntries, scoreEntry, wordsOf } from "./match";

const app = join(process.cwd(), "src/app/(dashboard)");
const everything = [
  ...quickActions.map(actionEntry), actionEntry(tourAction), ...navigation.map(pageEntry), ...morePages.map(pageEntry),
  ...classicPages.map(classicEntry), ...settingEntries, ...helpEntries,
];
const path = (href: string) => href.split(/[?#]/)[0];
const first = (query: string, entries = everything) => findEntries(entries, query)[0]?.entries[0]?.label;
const anywhere = (query: string) => findEntries(everything, query).flatMap(({ entries }) => entries.map(({ href }) => href));
const named = (label: string, group: SearchEntry["group"] = "envelope", keywords = ""): SearchEntry => ({ id: `${group}:${label}`, group, label, keywords, icon: navigation[0].icon });

describe("what search knows about", () => {
  it("lists every page in the new look", () => {
    /** Nobody goes to these on purpose. */
    const left = ["/new/loading-preview", "/new/unavailable", "/new/setup", "/new/imports/map-columns", "/new/settings/duplicates", "/new/plan"];
    const pages = readdirSync(join(app, "new"), { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => /(^|\/)page\.tsx$/.test(file) && !file.includes("["))
      .map((file) => `/new/${file}`.replace(/\/page\.tsx$/, ""));
    const listed = new Set(everything.map(({ href }) => path(href!)));
    expect(pages.length).toBeGreaterThan(30);
    expect(pages.filter((page) => !listed.has(page) && !left.includes(page))).toEqual([]);
  });
  it("only leads to pages that exist", () => {
    const article = /^\/new\/help\/(?!contact$)([^/]+)$/;
    expect(everything.map(({ href }) => path(href!)).filter((href) => !(article.test(href) ? helpArticle(article.exec(href)![1]) : existsSync(join(app, href, "page.tsx"))))).toEqual([]);
  });
  it("never uses the same id twice", () => {
    const ids = everything.map(({ id }) => id);
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([]);
  });
  it("finds the monthly plan under Envelopes ahead of the comparison report", () => {
    expect(first("Monthly plan")).toBe("Envelopes");
    expect(anywhere("budget targets")).toContain("/new/budget");
    expect(everything.some(({ href }) => href === "/new/plan")).toBe(false);
  });
  it.each([
    ["monthly plan", "plan-your-month"], ["spending history", "plan-your-month"], ["review changes", "plan-your-month"],
    ["cover shortfall", "overspent"], ["edit purpose and details", "envelopes"], ["my balance looks wrong", "balance-looks-wrong"], ["what do I do when I get paid", "got-paid"],
  ])("finds the help article for %s", (query, slug) => expect(anywhere(query)).toContain(`/new/help/${slug}`));
  it.each([
    ["inbox", "/new/notifications"], ["all notifications", "/new/notifications"],
    ["dashboard", "/new"], ["categories", "/new/budget"], ["recurring", "/new/subscriptions"], ["bills", "/new/subscriptions"],
    ["money movement", "/new/payday"], ["credit cards", "/new/accounts"], ["non-cash assets", "/new/investments"], ["import queue", "/new/imports"],
    ["dashboard layout", "/new/settings/dashboard"], ["collaborators", "/new/settings/collaborators"], ["merchant", "/new/settings/merchants"],
    ["backup & restore", "/new/settings/backup"], ["delete budget", "/new/settings/account"], ["csv templates", "/new/settings/import-templates"],
    ["manage tags", "/new/tags"], ["tag reports", "/new/tags"], ["tag rules", "/new/tags/rules"],
  ])("still finds what the classic look calls %s", (query, href) => expect(anywhere(query)).toContain(href));
});

describe("tools", () => {
  const features = [{ key: "goals" as const, enabled: true, requiresPremium: true }, { key: "tags" as const, enabled: true, requiresPremium: false }, { key: "loans" as const, enabled: false, requiresPremium: true }];
  it("shows a page when its tool is on, and paid for if it has to be", () => {
    expect(hasTool(undefined, { features, hasPremium: false })).toBe(true);
    expect(hasTool(["goals", "income_buffer"], { features, hasPremium: true })).toBe(true);
    expect(hasTool(["goals"], { features, hasPremium: false })).toBe(false);
    expect(hasTool(["tags"], { features, hasPremium: false })).toBe(true);
    expect(hasTool(["loans"], { features, hasPremium: true })).toBe(false);
    expect(hasTool(["goals"], { features: [], hasPremium: true })).toBe(false);
  });
});

describe("matching", () => {
  it("reads plain words", () => expect(wordsOf("Mom’s Café & gas/oil")).toEqual(["moms", "cafe", "gas", "oil"]));
  it("needs every word", () => {
    expect(scoreEntry(named("Car repairs"), ["car", "rep"])).toBeGreaterThan(0);
    expect(scoreEntry(named("Car repairs"), ["car", "loan"])).toBe(0);
  });
  it("doesn't match letters scattered through a name", () => expect(first("trs", [named("Transactions", "page")])).toBeUndefined());
  it("puts an exact name first, whichever group it's in", () => {
    const entries = [...everything, named("Income tax"), named("Gifts"), named("Insurance", "goal")];
    expect(first("gifts", entries)).toBe("Gifts");
    expect(first("income", entries)).toBe("Income");
    expect(first("insurance", entries)).toBe("Insurance");
  });
  it("puts a name ahead of another word for something", () => expect(first("transactions")).toBe("Transactions"));
  it("goes to the form when somebody asks to add something", () => {
    expect(first("add transaction")).toBe("Add transaction");
    expect(first("new envelope")).toBe("Add envelope");
    expect(anywhere("add envelope")[0]).toBe("/new/budget?action=new");
  });
  it("keeps two things with the same name", () => expect(findEntries([named("Travel"), named("Travel", "tag"), named("Travel", "goal")], "travel")).toHaveLength(3));
  it("lists everything that can be added", () => {
    const actions = findEntries(everything, "add").find(({ group }) => group === "action")?.entries ?? [];
    for (const { label } of quickActions) expect(actions.map((action) => action.label)).toContain(label);
  });
  it("shows only the best few of each kind", () => expect(findEntries(Array.from({ length: 20 }, (_, i) => named(`Trip ${i}`)), "trip")[0].entries).toHaveLength(6));
  it("finds nothing for nothing", () => {
    expect(findEntries(everything, "  ")).toEqual([]);
    expect(findEntries(everything, "zzzz")).toEqual([]);
  });
});
