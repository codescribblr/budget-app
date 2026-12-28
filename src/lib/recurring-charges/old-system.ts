import { mostShared } from "./match";
import type { Choice, Stream } from "./types";

/** The older recurring transactions page. A budget uses one system or the other, never both. */
export type System = "old" | "new";

export interface OldItem {
  id: number;
  name: string;
  cents: number;
  frequency: string;
  status: "suggested" | "confirmed" | "paused" | "dismissed" | "inactive";
  remind: boolean;
}

/** What it takes to find an old item in a new search. */
export interface OldItemToFind extends OldItem {
  /** The person whose reminder it was. */
  userId: string;
  merchantKey: string | null;
  payments: number[];
}

export interface MovePlan {
  /** Things the person kept. They stay even if the new search isn't sure about them. */
  comesOver: OldItem[];
  /** Things the person dismissed. They stay hidden. */
  staysHidden: OldItem[];
  /** Guesses nobody confirmed. The new search decides again from scratch. */
  checkedAgain: OldItem[];
}

export function planMove(items: OldItem[]): MovePlan {
  const having = (...statuses: OldItem["status"][]) => items.filter((item) => statuses.includes(item.status));
  return {
    comesOver: having("confirmed", "paused"),
    staysHidden: having("dismissed"),
    checkedAgain: having("suggested", "inactive"),
  };
}

export const choiceFor = (item: OldItem): Choice | null =>
  item.status === "confirmed" || item.status === "paused" ? "keep" : item.status === "dismissed" ? "hide" : null;

/** Close enough that it's likely the same bill, with room for a price change. */
const closeAmount = (a: number, b: number) => Math.max(a, b) <= Math.min(a, b) * 1.5;

/**
 * Which result each kept or dismissed item turned into. The payments it had say so
 * for sure. Without any, it's the same merchant at about the same price.
 */
export function carryOver<T extends OldItemToFind>(items: T[], streams: Stream[]): Map<string, T> {
  // Something kept wins over something dismissed.
  const chosen = items.filter(choiceFor).sort((a, b) => Number(choiceFor(b) === "keep") - Number(choiceFor(a) === "keep"));
  const found = new Map<string, T>();
  const placed = new Set<T>();
  const place = (key: string | undefined, item: T) => {
    if (!key || found.has(key) || placed.has(item)) return;
    found.set(key, item);
    placed.add(item);
  };
  for (const { key, item } of mostShared(streams, chosen)) place(key, item);
  for (const item of chosen) {
    if (item.payments.length) continue;
    const gap = ({ purchases }: Stream) => Math.abs(purchases[purchases.length - 1].cents - item.cents);
    const [best] = streams
      .filter(({ key, purchases }) => {
        const last = purchases[purchases.length - 1];
        return !found.has(key) && last.merchantKey === item.merchantKey && closeAmount(last.cents, item.cents);
      })
      .sort((a, b) => b.purchases.length - a.purchases.length || gap(a) - gap(b));
    place(best?.key, item);
  }
  return found;
}
