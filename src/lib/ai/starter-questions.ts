import type { DashboardActivity } from "../dashboard-activity";
import { homeInsights } from "../home-insights";
import { monthName } from "../home-status";
import { cents, money, ordinaryEnvelopes } from "../new-look";
import type { Category, CreditCard } from "../types";

/** The questions a new chat starts with, picked from this person's budget. See docs/HOME_INSIGHTS.md. */

export type StarterIcon = "spending" | "cover" | "debt" | "fund" | "report" | "flow" | "review";
export interface Starter {
  icon: StarterIcon;
  title: string;
  detail: string;
  prompt: string;
}

const shown = 3;
const fundingDays = 10;

const weeklyReview: Starter = {
  icon: "review",
  title: "Set up a weekly review",
  detail: "Revisit a report every week",
  prompt: "Build a spending report for this month with top merchants and set up a weekly in-app review.",
};
const general: Starter[] = [
  {
    icon: "report",
    title: "Explore my spending",
    detail: "Compare spending across envelopes",
    prompt: "Build an interactive report showing my spending by envelope this month, with a breakdown and a table.",
  },
  {
    icon: "flow",
    title: "Map my cash flow",
    detail: "Follow money coming in and going out",
    prompt: "Make a money flow diagram and a monthly trend for the last three months.",
  },
];

/** The one thing this budget points to: an envelope that's over, a card balance carried over, or a new month. */
function situation(categories: Category[], cards: CreditCard[], available: number, today: string): Starter | null {
  const [over] = ordinaryEnvelopes(categories)
    .filter((category) => cents(category.current_balance) < 0)
    .sort((a, b) => a.current_balance - b.current_balance);
  if (over) {
    const short = money(-over.current_balance);
    return {
      icon: "cover", title: `How should I cover ${over.name}?`, detail: `It’s over by ${short}`,
      prompt: `${over.name} is over by ${short}. Which of my envelopes could cover it with the least trouble, and why?`,
    };
  }
  const carried = cards.filter((card) => (card.carried_debt_balance ?? 0) > 0);
  if (carried.length) {
    const total = money(carried.reduce((sum, card) => sum + cents(card.carried_debt_balance!), 0) / 100);
    return {
      icon: "debt", title: "Plan my card payoff", detail: `${total} carried over`,
      prompt: `I’m carrying ${total} on ${carried.map(({ name }) => name).join(" and ")} from earlier billing cycles. Look at my budget and suggest a monthly payment I could keep up.`,
    };
  }
  if (available > 0 && Number(today.slice(8)) <= fundingDays) {
    const month = monthName(today);
    return {
      icon: "fund", title: `Plan ${month} with me`, detail: `${money(available)} is available`,
      prompt: `I have ${money(available)} available at the start of ${month}. Going by my envelopes and what I usually spend, what should I fund first?`,
    };
  }
  return null;
}

export function starterQuestions({ categories, cards, available, activity, reviewing, today }: {
  categories: Category[];
  cards: CreditCard[];
  available: number;
  /** Null when it couldn't be read. The other questions still work. */
  activity: Pick<DashboardActivity, "spending" | "waiting"> | null;
  /** They already have a review on a schedule. */
  reviewing: boolean;
  today: string;
}): Starter[] {
  const [insight] = activity
    ? homeInsights({ categories, spending: activity.spending, waiting: activity.waiting, changes: [], coming: [], today, canEdit: true })
    : [];
  const own = situation(categories, cards, available, today);
  return [
    ...(insight ? [{ icon: "spending" as const, title: insight.question.title, detail: insight.title, prompt: insight.question.prompt }] : []),
    ...(own ? [own] : []),
    ...(reviewing ? general : [weeklyReview, ...general]),
  ].slice(0, shown);
}
