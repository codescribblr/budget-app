import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { currentInterfacePath, interfaceRoute } from "../new-look";
import { worksWithoutBudget } from "../tab-budget";
import { articlesFor, helpArticle, helpArticles } from "./articles";
import { classicHelpPath, helpFrom, movedHelp, newHelpPath } from "./moved";
import { findHelp } from "./search";
import { textParts } from "./text";

const app = join(process.cwd(), "src/app/(dashboard)");
const pageExists = (href: string) => existsSync(join(app, href, "page.tsx"));
/** Whether an address in an article opens something, its section included. */
function opens(href: string) {
  const [address, section] = href.split("#"), path = address.split("?")[0];
  const slug = /^\/new\/help\/([^/]+)$/.exec(path)?.[1];
  if (slug && slug !== "contact") {
    const article = helpArticle(slug);
    return !!article && (!section || !!article.more?.some(({ id }) => id === section));
  }
  return pageExists(path);
}
const texts = helpArticles.flatMap(({ slug, title, summary, answer, steps = [], more = [] }) =>
  [title, summary, answer, ...[...steps, ...more].flatMap((part) => [part.title, part.text])].map((text) => ({ slug, text })));
const links = [
  ...texts.flatMap(({ slug, text }) => textParts(text).flatMap(({ href }) => (href ? [{ slug, href }] : []))),
  ...helpArticles.flatMap(({ slug, action }) => (action ? [{ slug, href: action.href }] : [])),
];

describe("help articles", () => {
  it("have their own names", () => {
    expect(new Set(helpArticles.map(({ slug }) => slug)).size).toBe(helpArticles.length);
    expect(new Set(helpArticles.map(({ title }) => title)).size).toBe(helpArticles.length);
    expect(helpArticles.map(({ slug }) => slug)).not.toContain("contact");
  });
  it("only link to pages that exist, and never to the classic look", () => {
    expect(links.length).toBeGreaterThan(80);
    expect(links.filter(({ href }) => !href.startsWith("/new") || !opens(href))).toEqual([]);
  });
  it("lead on to other articles, not themselves", () => {
    for (const { slug, related } of helpArticles) {
      expect(related.length, slug).toBeGreaterThan(0);
      expect(related.filter((other) => other === slug || !helpArticle(other)), slug).toEqual([]);
    }
  });
  it("are about real pages", () => {
    expect(helpArticles.flatMap(({ pages }) => pages).filter((page) => !pageExists(page) && !existsSync(join(app, page, "[id]/page.tsx")))).toEqual([]);
  });
  it("show every label and link as one, with no stray marks", () => {
    for (const { slug, text } of texts) expect(textParts(text).map((part) => part.text).join(""), slug).not.toMatch(/\*|\]\(|—|--/);
  });
});

describe("old help links", () => {
  const classic = readdirSync(join(app, "help"), { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/")).filter((file) => file.endsWith("/page.tsx")).map((file) => file.replace(/\/page\.tsx$/, ""));
  it("all lead to a new page", () => {
    expect(classic.length).toBeGreaterThan(30);
    expect(classic.filter((page) => !movedHelp[page])).toEqual([]);
    expect(Object.values(movedHelp).filter((to) => !opens(`/new/help/${to}`))).toEqual([]);
  });
  it("keep their section", () => {
    for (const section of ["monthly-budget", "suggestions", "cover"]) {
      const path = newHelpPath(`/help/features/envelopes#${section}`)!;
      expect(path).toBe(`/new/help/plan-your-month#${section}`);
      expect(opens(path)).toBe(true);
    }
    expect(newHelpPath("/help/budgets/rentals")).toBe("/new/help/second-budget#rentals");
  });
  it("open help when the page is unknown, and leave everything else alone", () => {
    expect(newHelpPath("/help")).toBe("/new/help");
    expect(newHelpPath("/help/")).toBe("/new/help");
    expect(newHelpPath("/help/nothing/here")).toBe("/new/help");
    expect(newHelpPath("/helpful")).toBeNull();
    expect(newHelpPath("/new/help")).toBeNull();
  });
  it("follow the look somebody is using", () => {
    expect(currentInterfacePath("/help/features/loans", true)).toBe("/new/help/loans-and-property");
    expect(currentInterfacePath("/help/features/loans", false)).toBe("/help/features/loans");
    expect(interfaceRoute("/help/support/contact", "new")).toBe("/new/help/contact");
  });
  it("go back to a classic page that exists from every new one", () => {
    for (const slug of ["", ...helpArticles.map(({ slug }) => `/${slug}`), "/contact"]) {
      const path = classicHelpPath(`/new/help${slug}`)!;
      expect(pageExists(path), `${slug} → ${path}`).toBe(true);
      expect(interfaceRoute(`/new/help${slug}`, "classic")).toBe(path);
    }
  });
});

describe("help about the page somebody was on", () => {
  it("knows where they came from", () => {
    expect(helpFrom("/new/budget")).toBe("/new/help?from=%2Fnew%2Fbudget");
    expect(helpFrom("/new/help/got-paid")).toBe("/new/help");
  });
  it.each([
    ["/new/payday", "got-paid"], ["/new/accounts/12", "balance-looks-wrong"], ["/new/imports/abc", "import-transactions"], ["/new/budget/7", "overspent"],
    ["/new/settings/backup", "backups"], ["/new/goals", "goals"], ["/new/transactions", "fix-a-transaction"], ["/new/settings/collaborators", "share-budget"],
  ])("offers something for %s", (page, slug) => expect(articlesFor(page).map((article) => article.slug)).toContain(slug));
  it("doesn't offer everything about a parent page", () => {
    for (const page of ["/new/budget", "/new/accounts", "/new/imports", "/new/transactions", "/new"]) expect(articlesFor(page).length, page).toBeLessThanOrEqual(6);
  });
});

describe("help search", () => {
  const best = (query: string) => findHelp(query).slice(0, 3).map(({ slug }) => slug);
  it.each([
    // What somebody would type, and the article that answers it. It has to be the first one.
    ["my balance looks wrong", "balance-looks-wrong"], ["bank balance doesn't match", "balance-looks-wrong"], ["account balance is off", "balance-looks-wrong"],
    ["i got paid", "got-paid"], ["payday", "got-paid"], ["paycheck", "got-paid"], ["what do i do with my paycheck", "got-paid"],
    ["i overspent", "overspent"], ["went over budget on groceries", "overspent"], ["envelope is negative", "overspent"],
    ["available to save is negative", "available-to-save"], ["wrong category", "fix-a-transaction"], ["delete a transaction", "fix-a-transaction"],
    ["duplicate transactions", "duplicates"], ["charged twice", "duplicates"], ["refund", "refund"], ["returned something to the store", "refund"],
    ["split a purchase", "split-a-purchase"], ["costco trip two categories", "split-a-purchase"], ["paid my credit card", "card-payment"], ["credit card payment", "card-payment"],
    ["wrote a check", "pending-checks"], ["new month", "new-month"], ["how do i start", "start-here"], ["get started", "start-here"], ["import from my bank", "import-transactions"], ["upload csv", "import-transactions"],
    ["switch from ynab", "switch-apps"], ["mint", "switch-apps"], ["change monthly budget", "plan-your-month"], ["rename an envelope", "envelopes"], ["delete category", "envelopes"],
    ["save for a vacation", "goals"], ["pay off debt", "goals"], ["freelance income", "irregular-income"], ["income buffer", "irregular-income"], ["add my wife", "share-budget"], ["invite partner", "share-budget"],
    ["rental property", "second-budget"], ["move account to another budget", "move-accounts"], ["mortgage", "loans-and-property"], ["cancel netflix", "subscriptions"],
    ["stop emails", "notifications"], ["restore backup", "backups"], ["cancel premium", "plans-and-tools"], ["upgrade", "plans-and-tools"], ["forgot password", "password-and-login"], ["delete my account", "password-and-login"],
    ["chatgpt", "ai-agents"], ["what is an envelope", "how-it-works"], ["net worth", "reports"], ["where does my money go", "reports"],
  ])("answers “%s”", (query, slug) => expect(best(query)[0]).toBe(slug));
  it.each([["undo a mistake", "backups"], ["pasword reset", "password-and-login"], ["refnd", "refund"], ["duplicats", "duplicates"]])("has the answer near the top for “%s”", (query, slug) => expect(best(query)).toContain(slug));
  it("finds nothing for nonsense", () => {
    expect(findHelp("zzqx")).toEqual([]);
    expect(findHelp("  ")).toEqual([]);
    expect(findHelp("?!")).toEqual([]);
  });
});

describe("help without a budget", () => {
  it("opens for somebody who was removed from their only budget", () => {
    for (const page of ["/new/help", "/new/help/contact", ...helpArticles.map(({ slug }) => `/new/help/${slug}`)])
      expect(worksWithoutBudget(page), page).toBe(true);
    expect(worksWithoutBudget("/new/helpful")).toBe(false);
  });
});
