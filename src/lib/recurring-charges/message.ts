import { formatBudgetSections } from "@/lib/notifications/email-message-formatter";
import type { SharedMessage } from "@/lib/notifications/notification-service";
import type { NotificationData } from "@/lib/notifications/types";
import { inBudget } from "@/lib/tab-budget";
import { changeAlert, upcomingAlert, wants, weekToSend } from "./alerts";
import { addDays } from "./schedule";
import type { AlertSettings, DateOnly, Message, OwnSettings, RecurringCharge } from "./types";
import { aboutDollars, changeWords, dayAndDate, expected } from "./words";

export interface Listener {
  /** The day the budget started here. Price changes up to then are old news. */
  since: DateOnly;
  settings: AlertSettings;
  own: Map<string, OwnSettings>;
  /** The week of the last roundup this person got for this budget. */
  lastRoundup: DateOnly | null;
}

/** Everything to tell this person today, or null. Price changes ride along with the roundup. */
export function messageFor(charges: RecurringCharge[], { since, settings, own, lastRoundup }: Listener, today: DateOnly): Message | null {
  const weekOf = weekToSend(today, settings.weekday, lastRoundup);
  const alerts = charges
    .flatMap((charge) => [changeAlert(charge, today), weekOf && upcomingAlert(charge, today, weekOf)]
      .filter((alert) => !!alert)
      .filter((alert) => alert.type === "upcoming" || alert.date > since)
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
  /** Where "Manage notification preferences" goes, in place of the general settings. */
  settingsUrl: string;
}

const count = (many: number, thing: string) => `${many} ${thing}${many === 1 ? "" : "s"}`;

/** One message in the words for the bell, a phone and an email. The site's address has no slash at the end. */
export function toNotification(
  { id, day, weekOf, alerts }: Message & { id: string | number },
  charges: RecurringCharge[],
  budgetId: number,
  siteUrl: string,
): Omit<NotificationData, "userId"> & { metadata: MessageDetails } {
  const known = new Map(charges.map((charge) => [charge.key, charge]));
  const all = alerts.flatMap((alert) => (known.has(alert.chargeKey) ? [{ alert, charge: known.get(alert.chargeKey)! }] : []));
  const changes = all.filter(({ alert }) => alert.type !== "upcoming").map(({ alert, charge }) => changeWords(alert, charge));
  const row = ({ alert, charge }: (typeof all)[number]) => ({ name: alert.name, when: dayAndDate(alert.date), amount: expected(charge, alert.cents) });
  const thisWeek = all.filter(({ alert }) => alert.type === "upcoming" && !alert.early);
  const week = thisWeek.map(row);
  const early = all.filter(({ alert }) => alert.early).map(row);
  const isRoundup = !!week.length || !!early.length;
  const total = aboutDollars(thisWeek.reduce((sum, { alert }) => sum + alert.cents, 0)).toLowerCase();

  const what =
    week.length > 1 ? `${week.length} payments expected this week, ${total}`
    : week.length ? `${week[0].name} is expected ${week[0].when}`
    : early.length ? `${early[0].name} renews ${early[0].when}${early.length > 1 ? `, and ${early.length - 1} more` : ""}`
    : changes.length > 1 ? count(changes.length, "price change")
    : changes[0].title;
  const lines = [
    ...changes.map(({ title, detail }) => `${title}. ${detail}`),
    ...week.map(({ name, when, amount }) => `${name}: ${amount}, ${when}`),
    ...early.map(({ name, when, amount }) => `Coming up, ${name}: ${amount}, ${when}`),
  ];
  return {
    notificationTypeId: `recurring_charge_${isRoundup ? "upcoming" : all[0].alert.type}`,
    title: isRoundup && changes.length ? `${what}, and ${count(changes.length, "price change")}` : what,
    message: !isRoundup && changes.length === 1 ? changes[0].detail : lines.join("\n"),
    actionUrl: siteUrl + inBudget("/new/subscriptions", budgetId),
    actionLabel: "See subscriptions & bills",
    metadata: {
      intro: week.length ? `Here’s what we expect from ${dayAndDate(day)} to ${dayAndDate(addDays(weekOf!, 6))}.` : "",
      week, early, changes,
      chooseUrl: siteUrl + inBudget(messageLink(id), budgetId),
      settingsUrl: siteUrl + inBudget("/new/subscriptions/alerts", budgetId),
    },
  };
}

/** What one budget has to say to somebody. */
export interface BudgetNews {
  budgetId: number;
  name: string;
  charges: RecurringCharge[];
  message: Message & { id: string | number };
}

/** One email and one push for somebody with news from several budgets. The title adds them all together. */
export function toOneMessage(news: BudgetNews[], siteUrl: string): SharedMessage {
  const parts = news.map(({ budgetId, name, charges, message }) => ({ name, ...toNotification(message, charges, budgetId, siteUrl) }));
  const everything = {
    ...news[0].message,
    weekOf: news.find(({ message }) => message.weekOf)?.message.weekOf ?? null,
    alerts: news.flatMap(({ message }) => message.alerts),
  };
  return {
    title: toNotification(everything, news.flatMap(({ charges }) => charges), news[0].budgetId, siteUrl).title,
    message: parts.map(({ name, title }) => `${name}: ${title}`).join("\n"),
    html: formatBudgetSections(parts.map(({ name, message, metadata, actionUrl, actionLabel }) => ({ budget: name, message, metadata, url: actionUrl!, label: `${actionLabel} in ${name}` }))),
    url: `${siteUrl}/notifications`,
    // Alert choices belong to the person, so any of the budgets opens the same ones.
    settingsUrl: parts[0].metadata.settingsUrl,
  };
}
