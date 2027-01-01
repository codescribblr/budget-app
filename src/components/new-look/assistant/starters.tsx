"use client";
import {
  ArrowDownLeft,
  CalendarClock,
  ChartColumn,
  CreditCard,
  LifeBuoy,
  Network,
  Sprout,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { starterQuestions, type StarterIcon } from "@/lib/ai/starter-questions";
import type { DashboardActivity } from "@/lib/dashboard-activity";
import { useBudget } from "../budget-context";
import { SkeletonLine } from "../home-skeleton";
import { useBudgetResource } from "../use-budget-resource";

const icons: Record<StarterIcon, LucideIcon> = {
  spending: TrendingUp,
  cover: LifeBuoy,
  debt: CreditCard,
  fund: Sprout,
  report: ChartColumn,
  flow: Network,
  review: CalendarClock,
};

/** Three questions worth asking about this budget. Picking one only fills in the message. */
export function Starters({
  reviewing,
  onPick,
}: {
  /** Whether a review is scheduled already. Null until that's known. */
  reviewing: boolean | null;
  onPick: (prompt: string) => void;
}) {
  const { data, today } = useBudget();
  const activity = useBudgetResource<DashboardActivity>(
    data
      ? `/api/new/dashboard-activity?accountId=${data.identity.activeAccountId}&today=${today}`
      : null,
    ["transactions", "imports", "balances"],
  );
  if (!data || reviewing === null || (!activity.data && !activity.error))
    return (
      <div className="ba-ideas" role="status">
        <span className="sr-only">Finding questions for your budget</span>
        {[0, 1, 2].map((row) => (
          <div className="ba-idea-loading" key={row} aria-hidden="true">
            <SkeletonLine width="19px" height={19} />
            <span>
              <SkeletonLine width="55%" height={13} />
              <SkeletonLine width="75%" height={11} />
            </span>
          </div>
        ))}
      </div>
    );
  return (
    <div className="ba-ideas">
      {starterQuestions({
        categories: data.categories,
        cards: data.cards,
        available: data.summary.current_savings,
        activity: activity.data,
        reviewing,
        today,
      }).map(({ icon, title, detail, prompt }) => {
        const Icon = icons[icon];
        return (
          <button type="button" key={title} onClick={() => onPick(prompt)}>
            <Icon size={19} />
            <span>
              <strong>{title}</strong>
              <small>{detail}</small>
            </span>
            <ArrowDownLeft size={14} />
          </button>
        );
      })}
    </div>
  );
}
