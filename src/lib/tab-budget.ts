import { forgetImport } from "./import/handoff";

/**
 * Each browser tab keeps the budget it is showing and names it on every request, so two tabs can
 * have different budgets open and neither can save into the other's. The cookie only decides what
 * a new tab opens. `getActiveAccountId` reads the header and checks the person can open that budget.
 */
export const TAB_BUDGET_HEADER = "x-budget-id";
const KEY = "tab-budget";
const LIST = "/api/budget-accounts";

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

/** Wraps the browser's fetch once, so shared and older screens are covered without each one asking. */
export function installTabBudget(target: Pick<Window, "fetch" | "location"> = window) {
  const send = target.fetch.bind(target);

  async function lost(response: Response) {
    const list = await response.clone().json().catch(() => null) as { activeAccountId?: number | null; tabBudgetUnavailable?: boolean } | null;
    if (list?.tabBudgetUnavailable) {
      // It was deleted, or this person was removed from it, or someone else signed in here.
      setTabBudget(null);
      target.location.reload();
    } else if (list?.activeAccountId && !tabBudget()) setTabBudget(list.activeAccountId);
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
    else if (url.pathname === `${LIST}/switch` && response.ok) {
      const { accountId } = await response.clone().json() as { accountId: number };
      setTabBudget(accountId);
    }
    // Accepting an invitation opens that budget, through the cookie.
    else if (/^\/api\/invitations\/[^/]+\/accept$/.test(url.pathname) && response.ok) setTabBudget(null);
    // The page can't load its budget. Ask whether this tab can still open it.
    else if (url.pathname === "/api/new/budget-snapshot" && response.status === 403 && budget)
      void send(LIST, { headers: { [TAB_BUDGET_HEADER]: budget } }).then((list) => list.ok ? lost(list) : undefined).catch(() => {});
    return response;
  };
}
