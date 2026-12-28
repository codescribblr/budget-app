import { changeAlert } from "./alerts";
import { addDays, daysBetween } from "./schedule";
import type { Alert, DateOnly, Kind, RecurringCharge } from "./types";
import { changeWords, dollars, shortDate, yearlyCents } from "./words";

const soonDays = 14;
const newForDays = 31;

export interface Change {
  charge: RecurringCharge;
  type: Alert["type"] | "new";
  title: string;
  detail: string;
}

/** Everything the main page shows, worked out from the charges alone. */
export function overview(charges: RecurringCharge[], today: DateOnly) {
  const having = (status: RecurringCharge["status"]) => charges.filter((charge) => charge.status === status);
  const active = having("active");
  const soon = active
    .filter((charge) => charge.nextDate && charge.nextDate <= addDays(today, soonDays))
    .sort((a, b) => a.nextDate!.localeCompare(b.nextDate!));
  const yearly = (kind: Kind) =>
    active.filter((charge) => charge.kind === kind).reduce((sum, charge) => sum + yearlyCents(charge), 0);
  return {
    active,
    soon,
    unsure: having("unsure"),
    stopped: having("stopped"),
    changes: changes(active, today),
    yearlyCents: { subscription: yearly("subscription"), bill: yearly("bill") },
    soonCents: soon.reduce((sum, charge) => sum + charge.expectedCents, 0),
  };
}

const order: Change["type"][] = ["unusual", "increased", "new"];

/** The page shows every change, even to people who turned that alert off. */
function changes(active: RecurringCharge[], today: DateOnly): Change[] {
  const firstEver = active.map((charge) => charge.purchases[0].date).sort()[0];
  return active
    .flatMap((charge): Change[] => {
      const alert = changeAlert(charge, today);
      if (alert) return [{ charge, type: alert.type, ...changeWords(alert, charge) }];
      const [first] = charge.purchases;
      // With only a month of history everything looks new, so nothing is.
      const isNew =
        charge.purchases.length === 1 &&
        daysBetween(first.date, today) <= newForDays &&
        daysBetween(firstEver, first.date) >= 2 * newForDays;
      return isNew
        ? [{ charge, type: "new", title: `${charge.name} is new`, detail: `First charge was ${dollars(first.cents)} on ${shortDate(first.date)}.` }]
        : [];
    })
    .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
}

export type Sort = "next" | "cost" | "name";
export const sorts: Record<Sort, { label: string; compare: (a: RecurringCharge, b: RecurringCharge) => number }> = {
  next: { label: "Coming up next", compare: (a, b) => (a.nextDate ?? "9").localeCompare(b.nextDate ?? "9") },
  cost: { label: "Costs the most a year", compare: (a, b) => yearlyCents(b) - yearlyCents(a) },
  name: { label: "Name", compare: (a, b) => a.name.localeCompare(b.name) },
};
