import type { NotificationData } from "@/lib/notifications/types";
import { changeAlert, upcomingAlert, wants, weekToSend } from "./alerts";
import { addDays } from "./schedule";
import type { AlertSettings, DateOnly, Message, OwnSettings, RecurringCharge } from "./types";
import { aboutDollars, changeWords, dayAndDate, expected } from "./words";

export interface Listener {
  settings: AlertSettings;
  own: Map<string, OwnSettings>;
  /** The week of the last roundup this person got for this budget. */
  lastRoundup: DateOnly | null;
}

/** Everything to tell this person today, or null. Price changes ride along with the roundup. */
export function messageFor(charges: RecurringCharge[], { settings, own, lastRoundup }: Listener, today: DateOnly): Message | null {
  const weekOf = weekToSend(today, settings.weekday, lastRoundup);
  const alerts = charges
    .flatMap((charge) => [changeAlert(charge, today), weekOf && upcomingAlert(charge, today, weekOf)]
      .filter((alert) => !!alert)
      .filter((alert) => wants(alert.type, settings, own.get(charge.key))))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!alerts.length) return null;
  // An empty roundup doesn't use up the week. Something may still turn up tomorrow.
  return { day: today, weekOf: alerts.some(({ type }) => type === "upcoming") ? weekOf : null, alerts };
}

/** Where a message's own page is, with a switch for each thing in it. */
export const messageLink = (id: string | number) => `/new/subscriptions/alerts/${id}`;

/** What the email template needs. Every word is ready to show. */
export interface MessageDetails {
  intro: string;
  week: { name: string; when: string; amount: string }[];
  early: MessageDetails["week"];
  changes: { title: string; detail: string }[];
  chooseUrl: string;
}

const count = (many: number, thing: string) => `${many} ${thing}${many === 1 ? "" : "s"}`;

/** One message in the words for the bell, a phone and an email. */
export function toNotification(
  { day, weekOf, alerts }: Message,
  charges: RecurringCharge[],
  id: string | number,
  siteUrl: string,
): Omit<NotificationData, "userId"> & { metadata: MessageDetails } {
  const known = new Map(charges.map((charge) => [charge.key, charge]));
  const all = alerts.flatMap((alert) => (known.has(alert.chargeKey) ? [{ alert, charge: known.get(alert.chargeKey)! }] : []));
  const changes = all.filter(({ alert }) => alert.type !== "upcoming").map(({ alert, charge }) => changeWords(alert, charge));
  const row = ({ alert, charge }: (typeof all)[number]) => ({ name: alert.name, when: dayAndDate(alert.date), amount: expected(charge, alert.cents) });
  const due = all.filter(({ alert }) => alert.type === "upcoming" && !alert.early);
  const week = due.map(row);
  const early = all.filter(({ alert }) => alert.early).map(row);
  const total = aboutDollars(due.reduce((sum, { alert }) => sum + alert.cents, 0)).toLowerCase();

  const what =
    week.length > 1 ? `${week.length} due this week, ${total}`
    : week.length ? `${week[0].name} is due ${week[0].when}`
    : early.length ? `${early[0].name} renews ${early[0].when}${early.length > 1 ? `, and ${early.length - 1} more` : ""}`
    : changes.length > 1 ? count(changes.length, "price change")
    : changes[0].title;
  const lines = [
    ...changes.map(({ title, detail }) => `${title}. ${detail}`),
    ...week.map(({ name, when, amount }) => `${name}: ${amount}, ${when}`),
    ...early.map(({ name, when, amount }) => `Coming up, ${name}: ${amount}, ${when}`),
  ];
  return {
    notificationTypeId: `recurring_charge_${weekOf ? "upcoming" : all[0].alert.type}`,
    title: weekOf && changes.length ? `${what}, and ${count(changes.length, "price change")}` : what,
    message: !weekOf && changes.length === 1 ? changes[0].detail : lines.join("\n"),
    actionUrl: `${siteUrl}/new/subscriptions`,
    actionLabel: "See subscriptions & bills",
    metadata: {
      intro: week.length ? `Here’s what we expect from ${dayAndDate(day)} to ${dayAndDate(addDays(weekOf!, 6))}.` : "",
      week, early, changes,
      chooseUrl: `${siteUrl}${messageLink(id)}`,
    },
  };
}
