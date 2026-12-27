import type { Choice } from "./types";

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

/**
 * Which system may alert this person. Someone can belong to several budgets, so
 * the new system stays quiet for them until none of those budgets sends them old
 * alerts. The proposed database update refuses the notification as well.
 */
export const systemThatAlerts = (budgets: { system: System; hasOldAlerts: boolean }[]): System =>
  budgets.some((budget) => budget.system === "old" && budget.hasOldAlerts) ? "old" : "new";
