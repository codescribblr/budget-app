import { cents, money, ordinaryEnvelopes, remainingFunding, type Funding } from "./new-look";
import type { DashboardActivity } from "./dashboard-activity";
import { addDays, addMonths } from "./recurring-charges/schedule";
import type { RecurringCharge } from "./recurring-charges/types";
import { factFor, readsLike } from "./recurring-charges/merchants";
import { aboutDollars, shortDate } from "./recurring-charges/words";
import { monthName } from "./home-status";
import { knownPlace } from "./setup/statement";
import type { ChargeChange } from "./home-insights";
import type { Category } from "./types";

/** What each envelope's line on the home page says, and which envelopes get one. See docs/HOME.md. */

export const comingUpDays = 14;
const shown = 6;

/** What a charge is. "payment" is for one that repeats when nothing says what it's for. */
export type ChargeType = "subscription" | "bill" | "giving" | "annual fee" | "payment";

export interface ComingUp {
  chargeId: number;
  categoryId: number;
  name: string;
  type: ChargeType;
  /** The amount changes from one to the next, so it's an estimate. */
  varies: boolean;
  cents: number;
  date: string;
}

/** What the home page asks about subscriptions and bills, in one read. */
export interface Upcoming {
  coming: ComingUp[];
  changes: ChargeChange[];
}

/** A charge's saved kind can be a guess from its price. This only names a type the merchant or the bank's text supports. */
export function chargeType({ purchases }: Pick<RecurringCharge, "purchases">): ChargeType {
  const last = purchases[purchases.length - 1];
  const text = `${last.merchant} ${last.description}`;
  if (/\bANNUAL FEE\b/i.test(text)) return "annual fee";
  const fact = factFor(text);
  if (fact?.bills === "always" && fact.kind) return fact.kind;
  if ((knownPlace(last.merchant) ?? knownPlace(last.description))?.key === "giving") return "giving";
  const like = readsLike(last);
  return like === "bill" || like === "subscription" ? like : "payment";
}

const named = (name: string, type: ChargeType) =>
  type === "payment" ? `Regular ${name} payment` : name.toLowerCase().endsWith("membership") ? name : `${name} ${type}`;

/** Says what's coming up: who it's for, what kind it is, how much and when. */
export function comingUpWords(charges: ComingUp[]) {
  const [first, second] = charges;
  const total = charges.reduce((sum, charge) => sum + charge.cents, 0);
  const amount = charges.some(({ varies }) => varies) ? aboutDollars(total).toLowerCase() : money(total / 100);
  const same = charges.every(({ type }) => type === first.type);
  const plural = first.type === "giving" ? "giving payments" : `${first.type}s`;
  const what =
    charges.length === 1 ? named(first.name, first.type)
    : same && charges.every(({ name }) => name === first.name) ? `${charges.length} ${first.name} ${plural}`
    : charges.length > 2 ? `${charges.length} ${same ? plural : "payments"}`
    : same && first.type === "payment" ? `Regular ${first.name} and ${second.name} payments`
    : same ? `${first.name} and ${second.name} ${plural}`
    : `${named(first.name, first.type)} and ${named(second.name, second.type).replace(/^Regular/, "regular")}`;
  const last = charges[charges.length - 1].date;
  return `${what}: ${amount} expected ${last === first.date ? "" : "by "}${shortDate(last)}`;
}

/** Known charges in the next two weeks, split across envelopes the way the last payment was. */
export function comingUp(
  charges: RecurringCharge[],
  splits: { transaction_id: number; category_id: number; amount: number }[],
  today: string,
): ComingUp[] {
  const until = addDays(today, comingUpDays);
  return charges
    .filter(({ status, nextDate }) => status === "active" && nextDate && nextDate >= today && nextDate <= until)
    .flatMap((charge) => {
      const last = charge.purchases[charge.purchases.length - 1];
      const parts = splits.filter((split) => split.transaction_id === last.id && split.amount > 0);
      const total = parts.reduce((sum, part) => sum + part.amount, 0);
      return parts.map((part) => ({
        chargeId: Number(charge.key),
        categoryId: part.category_id,
        name: charge.name,
        type: chargeType(charge),
        varies: charge.price === "varies",
        cents: Math.round((charge.expectedCents * part.amount) / total),
        date: charge.nextDate!,
      }));
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

export interface EnvelopeLine {
  category: Category;
  /** What's coming up, or that it's over. Null when there's nothing to say. */
  note: string | null;
  /** The second half: whether it fits. */
  problem: string | null;
  /** "over" and "short" need something done. "wait" sorts itself out when the month is funded. */
  tone: "over" | "short" | "wait" | null;
  comingCents: number;
  /** For "wait": the month whose funding covers it. */
  month: string | null;
}

export function envelopeLine(category: Category, { charges, activity, funding, today }: {
  charges: ComingUp[];
  activity: DashboardActivity | null;
  funding: { month: string; categories: Funding[] };
  today: string;
}): EnvelopeLine {
  const balance = cents(category.current_balance);
  const mine = charges.filter((charge) => charge.categoryId === category.id);
  const coming = mine.reduce((sum, charge) => sum + charge.cents, 0);
  const line = (note: string | null, problem: string | null = null, tone: EnvelopeLine["tone"] = null): EnvelopeLine => ({ category, note, problem, tone, comingCents: coming, month: null });
  const note = mine.length ? comingUpWords(mine) : null;
  const wait = (month: string): EnvelopeLine => ({ ...line(note, `Covered once you fund ${month}`, "wait"), month });
  if (balance < 0) return line(note, `Over by ${money(-balance / 100)}`, "over");
  if (coming > balance) {
    const thisMonth = `${today.slice(0, 7)}-01`;
    const nextMonth = addMonths(thisMonth, 1);
    const comingNow = mine.filter((charge) => charge.date < nextMonth).reduce((sum, charge) => sum + charge.cents, 0);
    if (comingNow > balance) {
      const funded = funding.month.slice(0, 7) === today.slice(0, 7) ? (funding.categories.find((row) => row.categoryId === category.id)?.fundedAmount ?? 0) : 0;
      const left = cents(remainingFunding(category, funded));
      return comingNow > balance + left
        ? line(note, `${money((comingNow - balance - left) / 100)} short`, "short")
        : wait(monthName(thisMonth));
    }
    // What's left after this month is what next month's funding adds to.
    const added = cents(remainingFunding({ ...category, current_balance: (balance - comingNow) / 100 }, 0));
    const month = monthName(nextMonth);
    return coming > balance + added
      ? line(note, `${money((coming - balance - added) / 100)} short, even after ${month}’s funding`, "short")
      : wait(month);
  }
  if (note) return line(note);
  const usual = activity?.expectedSpending[category.id];
  // Early in the month this is just the budget again, so it only speaks up when it doesn't fit.
  return usual && cents(usual.amount) > balance
    ? line(`Expected spending: ${aboutDollars(cents(usual.amount)).toLowerCase()} more in ${monthName(today)}`)
    : line(null);
}

export interface HomeEnvelopeLists {
  usual: Category[];
  others: Category[];
}

/** Pinned first, then the most used. The order only changes when someone's habits do. */
export function usualEnvelopes(categories: Category[], activity: DashboardActivity | null): HomeEnvelopeLists {
  const envelopes = ordinaryEnvelopes(categories);
  if (!activity) return { usual: [], others: envelopes };
  const pinned = new Set(activity.pinned);
  const score = new Map(activity.used.map(({ id, purchases, looks }) => [id, purchases + looks]));
  const of = (category: Category) => score.get(category.id) ?? 0;
  const byUse = (a: Category, b: Category) => of(b) - of(a) || a.name.localeCompare(b.name);
  const first = envelopes.filter(({ id }) => pinned.has(id)).sort((a, b) => a.name.localeCompare(b.name));
  const rest = envelopes.filter((category) => !pinned.has(category.id) && of(category) > 0).sort(byUse);
  const usual = [...first, ...rest.slice(0, Math.max(0, shown - first.length))];
  const listed = new Set(usual.map(({ id }) => id));
  return { usual, others: envelopes.filter(({ id }) => !listed.has(id)) };
}

/** Envelopes that aren't on the list but have a reason to be seen: what needs fixing, and what funding will take care of. */
export function worthALook(lines: EnvelopeLine[]) {
  const fix = lines
    .filter(({ tone }) => tone === "over" || tone === "short")
    .sort((a, b) => Number(a.tone === "short") - Number(b.tone === "short") || a.category.current_balance - b.category.current_balance || a.category.name.localeCompare(b.category.name));
  return { fix, waiting: lines.filter(({ tone }) => tone === "wait") };
}
