/**
 * Recurring charges: subscriptions and bills found in a budget's transactions.
 * The design is in docs/SUBSCRIPTIONS.md. Everything here is plain data and
 * arithmetic. It reads no database, sends nothing and asks no AI by itself.
 *
 * "Subscription" already means the Jarback plan in this code, so these are
 * "recurring charges" here and "Subscriptions" on screen.
 */

/** YYYY-MM-DD. Never a Date, so a time zone can't move a charge to another day. */
export type DateOnly = string;

export type Rhythm =
  | "weekly"
  | "every-2-weeks"
  | "monthly"
  | "every-2-months"
  | "quarterly"
  | "twice-a-year"
  | "yearly";

export type Kind = "subscription" | "bill";
export type Price = "fixed" | "varies";

/**
 * Money out of the budget. Whoever loads these leaves out income, transfers,
 * card payments and refunds, and filters by budget.
 */
export interface Purchase {
  id: number;
  date: DateOnly;
  /** The shared merchant when there is one, so two people's imports match. */
  merchantKey: string;
  merchant: string;
  description: string;
  cents: number;
  envelope: string | null;
  paidFrom: string | null;
}

/** What is known about a merchant, or one thing a merchant sells. */
export interface MerchantFact {
  id: string;
  name: string;
  match: RegExp;
  bills: "always" | "sometimes" | "never";
  kind?: Kind;
  rhythm?: Rhythm;
  price?: Price;
  /** One charge of this many cents or more is the longer plan. */
  longer?: { from: number; rhythm: Rhythm };
}

/** Charges that look like the same thing being paid again. */
export interface Stream {
  key: string;
  fact: MerchantFact | null;
  purchases: Purchase[];
  rhythm: Rhythm | null;
  /** False when the rhythm is a guess from too few charges. */
  rhythmSure: boolean;
  price: Price;
}

export type RuleId =
  | "you-said"
  | "known-shop"
  | "known-biller"
  | "bill-words"
  | "same-amount"
  | "same-day"
  | "maybe"
  | "nothing-repeats"
  | "ai";

export interface Decision {
  answer: "yes" | "no" | "ask";
  rule: RuleId;
  /** Shown to the person as-is. */
  because: string;
  kind?: Kind;
}

export type Status = "active" | "unsure" | "stopped";

export interface RecurringCharge {
  key: string;
  name: string;
  kind: Kind;
  status: Status;
  rhythm: Rhythm;
  rhythmSure: boolean;
  price: Price;
  /** Oldest first. */
  purchases: Purchase[];
  /** What the next charge should be. */
  expectedCents: number;
  nextDate: DateOnly | null;
  envelope: string | null;
  paidFrom: string | null;
  rule: RuleId;
  because: string;
}

/** What a person said about one charge. It always wins. */
export type Choice = "keep" | "hide";

export type AlertType = "upcoming" | "increased" | "unusual";

export interface Alert {
  type: AlertType;
  chargeKey: string;
  name: string;
  /** One alert per type, charge and occasion, ever. */
  occasion: string;
  date: DateOnly;
  cents: number;
  /** Not expected this week, but rare enough to mention while there's time to cancel. */
  early?: boolean;
  /** For a change: the amount it is measured against, and where that came from. */
  usualCents?: number;
  lastTime?: { date: DateOnly; cents: number };
  lastYear?: { date: DateOnly; cents: number };
}

/** Everything one person hears about one budget in a day. */
export interface Message {
  day: DateOnly;
  /** The first day of the week it covers. Null when it only has price changes. */
  weekOf: DateOnly | null;
  alerts: Alert[];
}

export interface AlertSettings {
  /** The weekly roundup of what's expected. */
  upcoming: boolean;
  increased: boolean;
  unusual: boolean;
  /** The day the roundup comes. 0 is Sunday. */
  weekday: number;
  email: boolean;
  push: boolean;
}

/** One person's settings for one charge. Anything missing follows their usual settings. */
export type OwnSettings = Partial<Record<AlertType, boolean>>;
