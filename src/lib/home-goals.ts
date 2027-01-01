import { cents, money } from "./new-look";
import { daysBetween } from "./recurring-charges/schedule";
import { fullDate, shortDate } from "./recurring-charges/words";
import type { GoalWithDetails } from "./types";

/** Which goals the home page shows, and what it says about each. See docs/HOME_INSIGHTS.md. */

const shown = 3;
const soonDays = 60;
/** With a month or less to go, a monthly amount no longer helps. */
const lastStretchDays = 31;

export type GoalNeed = "overdue" | "behind" | "soon" | null;
export interface HomeGoal {
  id: number;
  name: string;
  need: GoalNeed;
  percent: number;
  /** "$1,200.00 of $3,000.00", or what's left of a debt. */
  amount: string;
  note: string;
  href: string;
}

const order: GoalNeed[] = ["overdue", "behind", "soon", null];

function homeGoal(goal: GoalWithDetails, today: string): HomeGoal & { due: string } {
  const debt = goal.goal_type === "debt-paydown";
  const now = Math.max(0, goal.current_balance ?? 0);
  const left = goal.remaining_amount ?? Math.max(0, debt ? now : goal.target_amount - now);
  const due = goal.target_date;
  const day = due && (due.slice(0, 4) === today.slice(0, 4) ? shortDate(due) : fullDate(due));
  const days = due ? daysBetween(today, due) : Infinity;
  const needed = goal.required_monthly_contribution ?? 0;
  // The server compares unrounded amounts, so a plan can look a fraction of a cent short.
  const behind = !!due && cents(needed) > cents(goal.monthly_contribution);
  const need: GoalNeed = days < 0 ? "overdue" : behind ? "behind" : days <= soonDays ? "soon" : null;
  const toGo = debt ? `${money(left)} still owed` : `${money(left)} to go`;
  const note =
    need === "overdue" ? `Was due ${day}, with ${toGo}`
    : days <= lastStretchDays ? `Due ${day}, with ${toGo}`
    : need === "behind" ? `Needs ${money(needed)} a month to make ${day}. ${goal.monthly_contribution > 0 ? `The plan is ${money(goal.monthly_contribution)}.` : "Nothing is planned yet."}`
    : due ? `On track for ${day}`
    : goal.monthly_contribution > 0 ? `${money(goal.monthly_contribution)} a month, no set date` : "No set date";
  return {
    id: goal.id, name: goal.name, need, note, due: due ?? "9999",
    percent: Math.round(Math.max(0, Math.min(100, goal.progress_percentage ?? 0))),
    amount: debt ? `${money(now)} left of ${money(goal.target_amount)}` : `${money(now)} of ${money(goal.target_amount)}`,
    href: `/new/goals?goal=${goal.id}`,
  };
}

/** The goals that need a look. When none do, the one that's due next. */
export function homeGoals(goals: GoalWithDetails[], today: string) {
  const open = goals
    .filter(({ status }) => status !== "completed" && status !== "paused")
    .map((goal) => homeGoal(goal, today))
    .sort((a, b) => order.indexOf(a.need) - order.indexOf(b.need) || a.due.localeCompare(b.due) || b.percent - a.percent || a.name.localeCompare(b.name));
  const needs = open.filter(({ need }) => need);
  const list = needs.length ? needs.slice(0, shown) : open.slice(0, 1);
  const rest = open.length - list.length;
  const unseen = needs.length - Math.min(needs.length, shown);
  return {
    goals: list,
    /** One line for the goals that aren't listed. */
    rest: !rest ? null
      : unseen ? `${rest} more ${rest === 1 ? "goal" : "goals"}, and ${unseen === rest ? (rest === 1 ? "it needs" : "they need") : `${unseen} ${unseen === 1 ? "needs" : "need"}`} a look too.`
      : `${rest} more ${rest === 1 ? "goal is" : "goals are"} moving along.`,
  };
}
