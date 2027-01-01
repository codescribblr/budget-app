import { money, ordinaryEnvelopes } from "@/lib/new-look";
import { longDate } from "@/lib/setup/schedule";
import type { SetupResult } from "@/lib/setup/types";
import type { BudgetData } from "../budget-context";

export type TourKind = "show" | "build";
export interface TourContext { data: BudgetData; today: string; result: SetupResult | null; canEdit: boolean }
export interface TourStop {
  id: string;
  /** Page this stop lives on. */
  path: string;
  /** Matches a data-tour attribute on a real control. */
  target?: string;
  title: string;
  body: (context: TourContext) => string;
  /** Guidance for the layout that opens each envelope in a dialog. */
  compactHint?: string;
  /** The one-line reason, kept apart from the instruction. */
  why?: string | ((context: TourContext) => string | null);
  /** What to do while the form is open, shown beside it. */
  form?: string;
  /** True once the budget shows this step has really happened. */
  done?: (context: TourContext) => boolean;
  doneText?: (context: TourContext) => string;
  /** Label for moving on without doing it. */
  skip?: string;
}
const envelopes = ({ data }: TourContext) => ordinaryEnvelopes(data.categories);
const count = (value: number, one: string, many = `${one}s`) => `${value} ${value === 1 ? one : many}`;

/** After setup: what we made, where it lives, and what to do next. */
const show: TourStop[] = [
  { id: "available", path: "/new", target: "available", title: "Money without a job",
    body: ({ data }) => { const value = data.summary.current_savings; return value > 0
      ? `“Available to save” is money you have that isn’t in an envelope yet. Right now that’s ${money(value)}. When it says $0, every dollar has a job.`
      : value < 0 ? `“Available to save” shows money that isn’t in an envelope. Yours is ${money(value)}, so the first dollars you’re paid go here to catch up.`
      : "“Available to save” is money that isn’t in an envelope yet. Yours says $0, which is the goal: every dollar has a job. It goes up when you’re paid."; } },
  { id: "envelopes", path: "/new/budget", target: "envelope", title: "Inside an envelope",
    body: (context) => {
      if (!envelopes(context).length) return context.canEdit
        ? "Create your first envelope, enter a monthly budget and choose “Add to draft”. You can review it before saving."
        : "There are no active envelopes yet. Once someone adds one, you can choose its name to see its spending history.";
      return "“Available” is today’s balance. Choose a name for suggestions in Overview, purchases in Activity and purpose in Details.";
    },
    compactHint: "Tap Done to return with your draft." },
  { id: "change", path: "/new/budget", target: "envelope-summary", title: "Will it fit your income?",
    body: ({ canEdit }) => canEdit
      ? "Try a monthly amount. The totals update as you type. Switching envelopes keeps your draft. Choose “Review changes”, then “Save changes”."
      : "Compare the monthly budget with projected income. These totals stay in view as you scroll, so you can see how much is left or how far the plan goes over.",
    why: (context) => context.canEdit && envelopes(context).length
      ? "Under a negative Available balance, Cover opens Adjust. Moves and adjustments take effect when you confirm them."
      : null },
  { id: "record", path: "/new/transactions", target: "add-transaction", title: "Record what you spend",
    body: () => "Each time you buy something, add it here and pick an envelope. The money comes out of that envelope right away. Your bank balance is separate: you update it under Accounts." },
  { id: "import", path: "/new/transactions", target: "import", title: "Or bring it in from your bank",
    body: () => "Download a file from your bank and import it. Jarback learns which envelope each store belongs to, so it gets quicker each time." },
  { id: "payday", path: "/new/payday", target: "fund", title: "What to do on payday",
    body: ({ result, today }) => `${result?.nextPayday && result.nextPayday >= today ? `On ${longDate(result.nextPayday)}, come` : "When you’re paid, come"} here. First record your pay so your balance is right, then fill what you’ll need before your next payday. Then fill the rest.` },
  { id: "caught-up", path: "/new", target: "caught-up", title: "Are you caught up?",
    body: () => "This always shows the one next thing to do, like reviewing purchases or updating a balance. When there’s nothing left, it says you’re caught up. A few minutes a week is enough." },
  { id: "next", path: "/new", target: "first-month", title: "Your next steps are here",
    body: () => "This list keeps track of your first month and checks things off as you do them. You can take this tour again from the menu." },
];

/** For someone who would rather build it themselves. Every stop waits on the real button. */
const build: TourStop[] = [
  { id: "account", path: "/new/accounts/manage", target: "add-account", title: "Start with the money you have",
    body: () => "Choose “Add account” and add the account you spend from. Use today’s balance from your bank app.",
    why: "A budget only plans money you already have. That’s what keeps it honest.",
    form: "Give it a name you’ll recognize, like Checking. Type today’s balance. Leave “include” on, so this money can go into envelopes.",
    done: ({ data }) => data.accounts.length > 0, doneText: ({ data }) => `You have ${money(data.accounts.reduce((total, row) => total + Number(row.balance), 0))} to work with. Add savings or cash the same way if you like.` },
  { id: "card", path: "/new/accounts/manage", target: "add-card", title: "Add credit cards, if you have any",
    body: () => "Choose “Add credit card” for each card you use. You’ll need the limit and how much credit is left.",
    why: "Money you owe isn’t money you can spend, so Jarback subtracts it.",
    form: "Your bank app shows both numbers. “Available credit” is the limit minus what you owe.",
    done: ({ data }) => data.cards.length > 0, doneText: () => "That balance is now counted. Add another, or keep going.", skip: "I don’t use cards" },
  { id: "income", path: "/new/income", target: "add-income", title: "Tell it what you bring home",
    body: () => "Choose “Add income source”. For take-home pay, use 0% tax and leave deductions empty. For gross pay, enter your tax rate and any pre-tax deductions.",
    why: "You’ll see this income next to your monthly budget on the Envelopes page.",
    form: "Using gross pay? Scroll to “Pre-tax deductions” to add amounts per paycheck or a percentage. Check the monthly estimate before choosing “Save income”.",
    done: ({ data }) => data.summary.monthly_net_income > 0, doneText: ({ data }) => `You can plan with ${money(data.summary.monthly_net_income)} a month.`, skip: "Do this later" },
  { id: "bill", path: "/new/budget/manage", target: "add-envelope", title: "Make your first envelope",
    body: () => "Choose “Add envelope” and make one for your biggest bill, usually rent or a mortgage.",
    why: "You’ll set a monthly amount now and put money in the envelope later.",
    form: "Enter the name and monthly funding target. Choose “Create envelope” to save it.",
    done: (context) => envelopes(context).length > 0, doneText: (context) => `“${envelopes(context)[0]?.name}” is ready. It’s empty for now, and that’s fine.` },
  { id: "more", path: "/new/budget/manage", target: "add-envelope", title: "Add the rest of your month",
    body: (context) => { const plan = envelopes(context).reduce((total, row) => total + Number(row.monthly_amount ?? 0), 0), income = context.data.summary.monthly_net_income;
      return `Now add your other bills, then groceries, gas, eating out and fun. Eight to fifteen is plenty. So far: ${count(envelopes(context).length, "envelope")}, ${money(plan)} a month${income > 0 ? ` of your ${money(income)}` : ""}.`; },
    why: "Add one for things that come once a year, like gifts and car repairs. Those are what usually break a budget.",
    form: "An estimate is fine. You can compare it with your spending later on Envelopes.",
    done: (context) => envelopes(context).length >= 5, doneText: (context) => `${count(envelopes(context).length, "envelope")} is a solid start. Keep adding, or go put money in them.`, skip: "That’s enough for now" },
  { id: "fund", path: "/new/payday", target: "fund", title: "Put your money in envelopes",
    body: ({ data }) => `You have ${money(data.summary.current_savings)} to use. Type how much to put in each envelope, starting with what you’ll need first. Then choose “Review allocation” and confirm.`,
    why: "Only fill envelopes with money you have today. The rest wait for payday.",
    form: "Check the amounts, then confirm. Your bank balance won’t change. You’re only deciding what the money is for.",
    done: ({ data }) => data.funding.categories.some((row) => row.fundedAmount > 0), doneText: () => "Those dollars have jobs now. You’ll do this same step every payday.", skip: "Do this later" },
  { id: "spend", path: "/new/transactions", target: "add-transaction", title: "Record one purchase",
    body: () => "Think of the last thing you bought. Choose “Add transaction”, enter it, and pick its envelope.",
    why: "This is the daily habit. It’s how an envelope knows what’s left.",
    form: "Enter the store and the amount, then pick the envelope it came out of.",
    done: ({ data }) => Object.values(data.spending).some((value) => Number(value) > 0), doneText: () => "That came out of its envelope. “Available to save” may look higher until you update your bank balance under Accounts, so do those two together.", skip: "Do this later" },
  { id: "caught-up", path: "/new", target: "caught-up", title: "Come back once a week",
    body: () => "This always shows the one next thing to do, like bringing in new spending or updating a balance. Do that until it says you’re caught up.",
    why: "Your first month will be messy. By the third, your amounts will be close." },
];
export const tourStops = (kind: TourKind) => kind === "build" ? build : show;

export interface TourPosition { kind: TourKind; at: number }
export function readPosition(text: string | null): TourPosition | null {
  try {
    const value = JSON.parse(text ?? "null");
    if (value?.kind !== "show" && value?.kind !== "build") return null;
    return Number.isInteger(value.at) && value.at >= 0 && value.at < tourStops(value.kind).length ? { kind: value.kind, at: value.at } : null;
  } catch { return null; }
}
/** Guided setup skips what is already in the budget, so coming back never repeats finished work. */
export function firstOpenStop(kind: TourKind, context: TourContext) {
  if (kind === "show") return 0;
  const at = build.findIndex((stop) => !stop.done?.(context));
  return at < 0 ? build.length - 1 : at;
}
interface Box { top: number; left: number; width: number; height: number }
/** Put the card under the control, above it, or beside it, wherever it fits. */
export function placeCard(target: Box, card: { width: number; height: number }, view: { width: number; height: number }) {
  const gap = 16, edge = 14, clamp = (value: number, max: number) => Math.max(edge, Math.min(value, max - edge));
  const left = clamp(target.left + target.width / 2 - card.width / 2, view.width - card.width), below = target.top + target.height + gap;
  if (below + card.height + edge <= view.height) return { top: below, left };
  if (target.top - gap - card.height >= edge) return { top: target.top - gap - card.height, left };
  const top = clamp(target.top, view.height - card.height);
  if (target.left + target.width + gap + card.width + edge <= view.width) return { top, left: target.left + target.width + gap };
  if (target.left - gap - card.width >= edge) return { top, left: target.left - gap - card.width };
  return { top: view.height - card.height - edge, left: view.width - card.width - edge };
}
