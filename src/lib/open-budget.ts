import { discardUnsavedChanges, hasUnsavedChanges } from "./deployment/unsaved-changes";
import { importUnderway } from "./import/handoff";
import { UNAVAILABLE } from "./tab-budget";

/** The same section in another budget. A page about one record goes back to its list. */
export function sameSection(pathname: string): string {
  if (pathname === UNAVAILABLE || pathname === "/new/setup" || !pathname.startsWith("/new/")) return "/new";
  if (pathname.startsWith("/new/credit-cards")) return "/new/accounts";
  if (pathname.startsWith("/new/imports")) return "/new/imports";
  if (pathname.startsWith("/new/assistant")) return "/new/assistant";
  const parts = pathname.split("/");
  const record = parts.findIndex((part) => /^\d+$|^[0-9a-f]{8}-[0-9a-f-]+$/i.test(part));
  return record < 0 ? pathname : parts.slice(0, record).join("/");
}

/**
 * Opens another budget in this tab, by loading the page again so nothing from the last one is left.
 * Answers false when the person has something unfinished and chose to stay. Otherwise the page is on its way.
 */
export async function openBudget(accountId: number, page = sameSection(window.location.pathname)): Promise<boolean> {
  const importing = importUnderway();
  if ((importing || hasUnsavedChanges()) && !window.confirm(importing
    ? "You haven’t finished importing a file here. Open the other budget and let the file go?"
    : "You have unsaved changes here. Open the other budget and discard them?")) return false;
  const response = await fetch("/api/budget-accounts/switch", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId }),
  });
  if (!response.ok) throw new Error("We couldn’t open that budget. Please try again.");
  discardUnsavedChanges();
  window.location.assign(page);
  // Buttons stay busy until the new page is here.
  return new Promise(() => {});
}
