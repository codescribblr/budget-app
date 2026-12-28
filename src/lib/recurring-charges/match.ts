import type { Choice, Stream } from "./types";

/** A saved item, with only what it takes to recognize it in a new search. */
export interface SavedItem {
  id: number;
  searchKey: string;
  choice: Choice | null;
  payments: number[];
}

/**
 * Which saved item each result is. They're matched by the payments they share,
 * because a key can change, and a "hide" must not land on the wrong one of two
 * similar bills. The key only decides when an item has no payments left.
 */
export function matchSaved(streams: Pick<Stream, "key" | "purchases">[], saved: SavedItem[]): Map<string, SavedItem> {
  const matched = new Map<string, SavedItem>();
  const used = new Set<number>();
  const pair = (key: string, item: SavedItem) => {
    if (matched.has(key) || used.has(item.id)) return;
    matched.set(key, item);
    used.add(item.id);
  };
  for (const { key, item } of mostShared(streams, saved)) pair(key, item);
  for (const item of saved)
    if (!item.payments.length && streams.some(({ key }) => key === item.searchKey)) pair(item.searchKey, item);
  return matched;
}

/** Every pair with a payment in common, the most first. */
export function mostShared<T extends { payments: number[] }>(streams: Pick<Stream, "key" | "purchases">[], items: T[]) {
  const owners = new Map<number, T[]>();
  for (const item of items) for (const id of item.payments) owners.set(id, [...(owners.get(id) ?? []), item]);
  return streams
    .flatMap(({ key, purchases }) => {
      const shared = new Map<T, number>();
      for (const { id } of purchases) for (const item of owners.get(id) ?? []) shared.set(item, (shared.get(item) ?? 0) + 1);
      return [...shared].map(([item, count]) => ({ key, item, count }));
    })
    .sort((a, b) => b.count - a.count);
}
