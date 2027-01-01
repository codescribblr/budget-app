"use client";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { DashboardActivity } from "@/lib/dashboard-activity";
import { homeStatus, type StatusKey } from "@/lib/home-status";
import { cents, money } from "@/lib/new-look";
import { useBudget } from "../budget-context";
import { useBudgetResource } from "../use-budget-resource";
import { SkeletonLine } from "../home-skeleton";
import { SkeletonRegion } from "../skeleton-sections";

const explains: Record<StatusKey, { slug: string; label: string }> = {
  purchases: { slug: "import-transactions", label: "How importing works" },
  balances: { slug: "balance-looks-wrong", label: "Why this happens" },
  envelopes: { slug: "overspent", label: "How to fix it" },
  month: { slug: "got-paid", label: "How funding works" },
  paycheck: { slug: "got-paid", label: "How funding works" },
};

/** The checks from Home, so what's wrong is already here before anyone describes it. */
export function useActivity() {
  const { data, today } = useBudget();
  return useBudgetResource<DashboardActivity>(
    data ? `/api/new/dashboard-activity?accountId=${data.identity.activeAccountId}&today=${today}` : null,
    ["transactions", "imports", "balances"],
  );
}

export function HelpAttention() {
  const { data, error, today, canEdit } = useBudget();
  const activity = useActivity();
  // Help still works when the budget can't be loaded. This part just isn't there.
  if ((error && !data) || (activity.error && !activity.data)) return null;
  if (!data || !activity.data) return <AttentionSkeleton />;
  const available = data.summary.current_savings;
  const buffer = data.categories.find((category) => category.is_buffer)?.current_balance ?? 0;
  const { checks, next } = homeStatus({ ...data, available, buffer, activity: activity.data, today });
  const rows = [
    ...(cents(available) < 0 ? [{
      key: "available", title: `Available to save is ${money(available)}`, detail: "More is set aside or owed than your accounts hold.",
      href: null, action: "", slug: "available-to-save", label: "What this means",
    }] : []),
    ...[...checks.filter(({ done }) => !done), ...(next?.key === "paycheck" ? [next] : [])]
      .map(({ key, title, detail, href, action }) => ({ key, title, detail, href, action, ...explains[key] })),
  ];
  return (
    <section className="nl-help-now" aria-labelledby="help-now">
      <h2 id="help-now">In your budget right now</h2>
      <ul>
        {!rows.length && <li><div><strong>Nothing needs attention</strong><small>We checked your balances, imports and envelopes.</small></div></li>}
        {rows.map(({ key, title, detail, href, action, slug, label }) => (
          <li key={key}>
            <div>
              <strong>{title}</strong>
              <small>{detail}</small>
            </div>
            <div className="nl-help-now-links">
              <Link href={`/new/help/${slug}`}>{label}<span className="sr-only">: {title}</span></Link>
              {href && canEdit && <Link className="nl-secondary" href={href}>{action}<span className="sr-only">: {title}</span> <ArrowRight size={15} aria-hidden="true" /></Link>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AttentionSkeleton() {
  return (
    <section className="nl-help-now" aria-labelledby="help-now-loading">
      <h2 id="help-now-loading">In your budget right now</h2>
      <SkeletonRegion label="Checking your budget">
        <ul>
          {[46, 34].map((width) => (
            <li key={width}>
              <div><SkeletonLine width={`${width}%`} height={17} /><SkeletonLine width={`${width + 25}%`} height={13} /></div>
              <div className="nl-help-now-links"><SkeletonLine width={96} height={36} /></div>
            </li>
          ))}
        </ul>
      </SkeletonRegion>
    </section>
  );
}
