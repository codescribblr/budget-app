import { freshFetch as fetch } from "@/lib/view-freshness";
import { resourceRefresh, resourcesForMutation } from "./resource-refresh";
export class BudgetRequestError extends Error {
  /** `answer` is everything the app sent back. */
  constructor(message: string, public status: number, public code?: string, public latest?: unknown, public answer?: unknown) { super(message); }
}
/** `saves` is false for a question that's too long for an address. Nothing on the page has to load again for that. */
export async function budgetRequest<T>(url: string, body?: unknown, method = "POST", { saves = body !== undefined } = {}): Promise<T> {
  const response = await fetch(url, body === undefined ? { cache: "no-store" } : {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new BudgetRequestError(data?.error || `Request failed (${response.status}). Please try again.`, response.status, data?.code, data?.latest, data);
  if (saves && typeof window !== "undefined" && window.location.pathname.startsWith("/new")) window.dispatchEvent(new Event("budget-mutated"));
  return data as T;
}
