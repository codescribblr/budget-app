import { billCatalog, findCatalog, spendingCatalog, yearlyCatalog, type CatalogItem } from "@/lib/setup/catalog";
import type { MoveResult } from "@/lib/setup/types";
import { noteFeature } from "@/lib/usage/client";
import type { AppId } from "./apps";
import type { OldBudget, OldTransaction } from "./read";

/** Turns an old budget's transactions into rows the server can add, and sends them a piece at a time. */
export interface HistoryTargets {
  /** Old category key to the envelope it became. */
  categories: Map<string, number>;
  accounts: Map<string, { id: number; card: boolean }>;
}
export type HistorySplit = { amount: number } & ({ categoryId: number } | { archive: string } | { system: "income" | "transfer" });
export interface HistoryRow {
  hash: string; date: string; description: string; type: "income" | "expense"; amount: number; accountId?: number; cardId?: number;
  tags: string[]; splits: HistorySplit[]; original: Record<string, string>;
}
export interface HistoryResult { added: number; already: number; matched: number; archived: string[] }
export const noCategory = "No category";

export function historyRows(budget: OldBudget, targets: HistoryTargets): HistoryRow[] {
  const labels = archiveNames(budget, targets);
  const place = (row: OldTransaction, key: string): Omit<HistorySplit, "amount"> => {
    const role = row.kind === "transfer" ? "transfer" : budget.categories.get(key)?.role ?? "spend", id = targets.categories.get(key);
    return role !== "spend" ? { system: role } : id ? { categoryId: id } : { archive: labels.get(key) ?? noCategory };
  };
  return budget.transactions.map((row) => {
    const account = row.account ? targets.accounts.get(row.account) : undefined;
    const splits = row.parts.length ? row.parts.map((part) => ({ ...place(row, part.category), amount: part.amount }) as HistorySplit)
      : [{ ...(row.kind === "spend" ? { archive: noCategory } : { system: row.kind }), amount: row.amount } as HistorySplit];
    return { hash: row.hash, date: row.date, description: row.payee, type: row.direction === "in" ? "income" : "expense", amount: row.amount, ...(account ? account.card ? { cardId: account.id } : { accountId: account.id } : {}), tags: row.tags, splits: join(splits), original: trim(row.original) };
  });
}
/** Two parts that land in one envelope read better as one. */
function join(splits: HistorySplit[]) {
  const seen = new Map<string, HistorySplit>();
  for (const { amount, ...place } of splits) {
    const key = JSON.stringify(place), found = seen.get(key);
    seen.set(key, { ...place, amount: Math.round(((found?.amount ?? 0) + amount) * 100) / 100 } as HistorySplit);
  }
  return [...seen.values()];
}
const trim = (row: Record<string, string>) => Object.fromEntries(Object.entries(row).slice(0, 40).map(([name, value]) => [name.slice(0, 80), value.slice(0, 1500)]));
/** Names for old categories without an envelope. "Insurance" in two groups must not become one. */
export function archiveNames(budget: OldBudget, targets: Pick<HistoryTargets, "categories">) {
  const loose = [...budget.categories.values()].filter((item) => item.role === "spend" && !targets.categories.has(item.key)), count = new Map<string, number>();
  for (const item of loose) count.set(item.name.toLowerCase(), (count.get(item.name.toLowerCase()) ?? 0) + 1);
  return new Map(loose.map((item) => [item.key, (count.get(item.name.toLowerCase())! > 1 && item.group ? `${item.group}: ${item.name}` : item.name).slice(0, 100)]));
}

export class HistoryError extends Error { constructor(message: string, readonly done: number) { super(message); } }
/** Rows are recognised by their hash, so trying again after a dropped connection never doubles anything. */
export async function sendHistory(rows: HistoryRow[], options: { budgetId: number; app: AppId | string; importId: string; onProgress?: (done: number) => void }): Promise<HistoryResult> {
  const result: HistoryResult = { added: 0, already: 0, matched: 0, archived: [] }, size = 250;
  for (let at = 0; at < rows.length; at += size) {
    const chunk = rows.slice(at, at + size);
    let response: Response, body: Partial<HistoryResult> & { error?: string } | null;
    try {
      response = await fetch("/api/import/history", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ budgetId: options.budgetId, app: options.app, importId: options.importId, rows: chunk, last: at + size >= rows.length }) });
      body = await response.json().catch(() => null);
    } catch { throw new HistoryError("The connection dropped partway through. What’s here is saved, and trying again picks up where it stopped.", at); }
    if (!response.ok || !body) throw new HistoryError(body?.error ?? "Something went wrong partway through. What’s here is saved, and trying again picks up where it stopped.", at);
    result.added += body.added ?? 0; result.already += body.already ?? 0; result.matched += body.matched ?? 0; result.archived.push(...body.archived ?? []);
    options.onProgress?.(Math.min(rows.length, at + size));
  }
  noteFeature("bring_history");
  return result;
}
export async function undoHistory(budgetId: number, importId: string): Promise<{ removed: number; kept: number }> {
  const response = await fetch("/api/import/history", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ budgetId, importId }) }), body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error ?? "We couldn’t undo that. Try again.");
  return body;
}

const plain = (name: string) => name.replace(/^[^\p{L}\p{N}($]+/u, "").trim().toLowerCase();
interface Named { id: number; name: string }
/** Where each old category and account most likely belongs now. Everything can be changed before it is used. */
export function suggestTargets(budget: OldBudget, now: { categories: Named[]; accounts: Named[]; cards: Named[] }, saved?: MoveResult | null): HistoryTargets {
  const byName = <T extends Named>(rows: T[], name: string) => rows.find((row) => plain(row.name) === plain(name)), kind = (name: string) => [billCatalog, spendingCatalog, yearlyCatalog].map((catalog) => findCatalog<CatalogItem>(catalog, name)?.key).find(Boolean) ?? null;
  const known = new Map((saved?.app === budget.app ? saved.links : []).map((link) => [link.old, link.envelope])), categories = new Map<string, number>(), accounts: HistoryTargets["accounts"] = new Map();
  for (const item of budget.categories.values()) {
    if (item.role !== "spend") continue;
    const link = known.get(item.key.slice(0, 220)), key = kind(item.name), alike = key ? now.categories.filter((row) => kind(row.name) === key) : [];
    const found = (link && byName(now.categories, link)) || byName(now.categories, item.name) || (known.size === 0 && alike.length === 1 ? alike[0] : undefined);
    if (found) categories.set(item.key, found.id);
  }
  for (const item of budget.accounts) {
    const link = saved?.app === budget.app ? saved.accounts.find((entry) => entry.old === item.name.slice(0, 200))?.name : undefined, name = link ?? item.name, card = byName(now.cards, name), account = byName(now.accounts, name);
    const found = item.type === "card" ? card ?? account : account ?? card;
    if (found) accounts.set(item.name, { id: found.id, card: found === card });
  }
  return { categories, accounts };
}

/** Carries the chosen files from one page to the next. They are too large, and too private, to store. */
let held: File[] | null = null;
export const holdOldFiles = (files: File[]) => { held = files; };
export const takeOldFiles = () => { const files = held; held = null; return files; };
