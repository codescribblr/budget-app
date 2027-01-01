import { forgetImport, importUnderway } from "./import/handoff";

/**
 * Each browser tab keeps the budget it is showing and names it on every request, so two tabs can
 * have different budgets open and neither can save into the other's. The cookie only decides what
 * a new tab opens. `getActiveAccountId` reads the header and checks the person can open that budget.
 */
export const TAB_BUDGET_HEADER = "x-budget-id";
const KEY = "tab-budget";
const LIST = "/api/budget-accounts";
/** Where a tab goes when its budget can't be opened. */
export const UNAVAILABLE = "/new/unavailable";
/** Creating a budget, reading personal notifications and getting help only require a login. */
export const worksWithoutBudget = (page: string) => page === UNAVAILABLE || page === "/new/settings/account" ||
  page === "/new/settings/notifications" || /^\/new\/notifications(?:\/\d+)?$/.test(page) || /^\/new\/help(?:\/|$)/.test(page);

let held: string | null = null;

export function tabBudget(): string | null {
  // Storage can be off. Memory still covers the tab until it reloads.
  try { return sessionStorage.getItem(KEY) ?? held; } catch { return held; }
}
export function setTabBudget(id: number | null) {
  const next = id === null ? null : String(id), before = tabBudget();
  held = next;
  try {
    if (before && before !== next) forgetImport();
    if (held) sessionStorage.setItem(KEY, held); else sessionStorage.removeItem(KEY);
  } catch { /* Held in memory. */ }
}

/** A link that opens in the budget it's about, whichever one was open last. */
export function inBudget(link: string, budgetId: number): string {
  const [rest, hash] = link.split("#"), [path, query] = rest.split("?");
  const params = new URLSearchParams(query);
  params.set("budget", String(budgetId));
  return `${path}?${params}${hash ? `#${hash}` : ""}`;
}

/** The budget named in an address, and that address without it. */
function budgetInLink(href: string) {
  const url = new URL(href), budget = url.searchParams.get("budget");
  if (budget === null) return null;
  url.searchParams.delete("budget");
  return { id: /^[1-9]\d*$/.test(budget) && Number.isSafeInteger(Number(budget)) ? Number(budget) : null, rest: url.pathname + url.search + url.hash };
}

/** Somebody followed a link inside the app. Another budget means loading everything again. */
export function followBudgetLink(target: Pick<Window, "location" | "history" | "confirm"> = window) {
  const link = budgetInLink(target.location.href);
  if (!link) return;
  if (link.id !== null && String(link.id) !== tabBudget()) {
    if (importUnderway() && !target.confirm("You haven’t finished importing a file here. Open the other budget and let the file go?")) target.history.back();
    else target.location.replace(target.location.href);
  } else target.history.replaceState(null, "", link.rest);
}

/** Wraps the browser's fetch once, so shared and older screens are covered without each one asking. */
export function installTabBudget(target: Pick<Window, "fetch" | "location" | "history"> = window) {
  const send = target.fetch.bind(target);

  // Before the page asks for anything. The address loses the name, so a later switch isn't undone by a reload.
  const link = budgetInLink(target.location.href);
  if (link) {
    target.history.replaceState(target.history.state, "", link.rest);
    if (link.id !== null) {
      setTabBudget(link.id);
      // It's now the last budget opened on this device. A budget they can't open is caught below.
      void send(`${LIST}/switch`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId: link.id }) }).catch(() => {});
    }
  }

  async function lost(response: Response) {
    const list = await response.clone().json().catch(() => null) as { activeAccountId?: number | null; tabBudgetUnavailable?: boolean } | null;
    if (list?.tabBudgetUnavailable) {
      // It was deleted, or this person was removed from it, or someone else signed in here.
      setTabBudget(null);
      if (/^\/new(\/|$)/.test(target.location.pathname)) target.location.replace(UNAVAILABLE);
      else target.location.reload();
    } else if (list?.activeAccountId) {
      if (!tabBudget()) setTabBudget(list.activeAccountId);
    // Somebody was removed from their only budget, or its owner deleted it.
    } else if (list?.activeAccountId === null && /^\/new(\/|$)/.test(target.location.pathname) && !worksWithoutBudget(target.location.pathname))
      target.location.replace(UNAVAILABLE);
  }

  target.fetch = async (input, init) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input), target.location.href);
    if (url.origin !== target.location.origin || !url.pathname.startsWith("/api/")) return send(input, init);

    const budget = tabBudget();
    const headers = new Headers(init?.headers ?? request?.headers);
    if (budget && !headers.has(TAB_BUDGET_HEADER)) headers.set(TAB_BUDGET_HEADER, budget);
    const response = await send(input, { ...init, headers });

    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (url.pathname === LIST && method === "GET" && response.ok) await lost(response);
    else if (url.pathname === `${LIST}/switch` && method === "POST" && response.ok) {
      const { accountId } = await response.clone().json() as { accountId: number };
      setTabBudget(accountId);
    }
    // Accepting an invitation opens that budget, through the cookie.
    else if (/^\/api\/invitations\/[^/]+\/accept$/.test(url.pathname) && response.ok) setTabBudget(null);
    // The page can't load its budget. Ask whether this tab can still open it, or has one at all.
    else if (url.pathname === "/api/new/budget-snapshot" && response.status === 403)
      void send(LIST, { headers: budget ? { [TAB_BUDGET_HEADER]: budget } : {} }).then((list) => list.ok ? lost(list) : undefined).catch(() => {});
    return response;
  };
}
