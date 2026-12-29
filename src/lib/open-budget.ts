import { discardUnsavedChanges, hasUnsavedChanges } from "./deployment/unsaved-changes";
import { importUnderway } from "./import/handoff";
import { coverPage } from "./page-cover";
import { UNAVAILABLE } from "./tab-budget";

/** The same section in another budget. A page about one record goes back to its list, unless it's about all of them. */
export function sameSection(pathname: string): string {
  if (pathname === UNAVAILABLE || pathname === "/new/setup" || !pathname.startsWith("/new/")) return "/new";
  if (pathname.startsWith("/new/settings/account/")) return pathname;
  if (pathname.startsWith("/new/credit-cards")) return "/new/accounts";
  if (pathname.startsWith("/new/imports")) return "/new/imports";
  if (pathname.startsWith("/new/assistant")) return "/new/assistant";
  const parts = pathname.split("/");
  const record = parts.findIndex((part) => /^\d+$|^[0-9a-f]{8}-[0-9a-f-]+$/i.test(part));
  return record < 0 ? pathname : parts.slice(0, record).join("/");
}

/** A connection this slow isn't going to answer, and the page is covered while it waits. */
const GIVE_UP = 30_000;

/** The browser's Back button can show the page as it was left: the last budget, still covered. */
function reloadWhenShownAgain(event: PageTransitionEvent) { if (event.persisted) window.location.reload(); }

/**
 * Opens another budget in this tab, by loading the page again so nothing from the last one is left.
 * Nothing on this page can be used until then, because it would still save to the last one.
 * Answers false when the person has something unfinished and chose to stay. Otherwise the page is on its way.
 */
export async function openBudget({ accountId, accountName }: { accountId: number; accountName: string }, page = sameSection(window.location.pathname)): Promise<boolean> {
  const importing = importUnderway();
  if ((importing || hasUnsavedChanges()) && !window.confirm(importing
    ? "You haven’t finished importing a file here. Open the other budget and let the file go?"
    : "You have unsaved changes here. Open the other budget and discard them?")) return false;
  const uncover = coverPage(`Opening ${accountName}…`);
  const response = await fetch("/api/budget-accounts/switch", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId }), signal: AbortSignal.timeout(GIVE_UP),
  }).catch(() => null);
  if (!response?.ok) {
    uncover();
    throw new Error("We couldn’t open that budget. Please try again.");
  }
  window.addEventListener("pageshow", reloadWhenShownAgain);
  discardUnsavedChanges();
  window.location.assign(page);
  // The page stays covered until the new one is here.
  return new Promise(() => {});
}
