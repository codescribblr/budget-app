"use client";
import { useState } from "react";
import Link from "next/link";
import { NativeSelect } from "./native-select";
import { SetupBones, SetupShell } from "@/components/setup/setup-shell";
import { PageSkeleton } from "./page-skeleton";
const views = [
  ["/new", "Home"],
  ["/new/setup", "Budget setup"],
  ["/new/budget", "Envelopes"],
  ["/new/budget/1", "Envelope details"],
  ["/new/budget/manage", "Manage envelopes"],
  ["/new/budget/organize", "Organize envelopes"],
  ["/new/accounts", "Account balances"],
  ["/new/accounts/manage", "Manage accounts"],
  ["/new/accounts/1", "Cash account details"],
  ["/new/credit-cards/1", "Credit card details"],
  ["/new/pending-checks", "Pending checks & deposits"],
  ["/new/transactions", "Transactions"],
  ["/new/transactions/duplicates", "Find duplicates"],
  ["/new/subscriptions", "Subscriptions & bills"],
  ["/new/subscriptions/1", "Subscription details"],
  ["/new/subscriptions/alerts", "Subscription alerts"],
  ["/new/subscriptions/alerts/1", "What was in an alert email"],
  ["/new/tags", "Tags"],
  ["/new/tags/1", "One tag"],
  ["/new/tags/compare", "Compare tags"],
  ["/new/tags/rules", "Automatic tagging"],
  ["/new/imports", "Imports"],
  ["/new/imports/preview", "Import review"],
  ["/new/imports/map-columns", "Column mapping"],
  ["/new/imports/history", "History from another app"],
  ["/new/income", "Income"],
  ["/new/payday", "Paycheck allocation"],
  ["/new/goals", "Goals & buffer"],
  ["/new/loans", "Loans"],
  ["/new/investments", "Investments"],
  ["/new/loans/1", "Account details"],
  ["/new/assistant", "Assistant workspace"],
  ["/new/assistant/reports/1", "Private report"],
  ["/new/reports", "Reports"],
  ["/new/reports?view=trends", "Spending trends"],
  ["/new/reports?view=plan", "Plan check"],
  ["/new/reports?view=envelope", "One envelope"],
  ["/new/reports/net-worth", "Net worth"],
  ["/new/retirement", "Retirement"],
  ["/new/settings/account", "Manage budgets"],
  ["/new/settings/account/move", "Move accounts"],
  ["/new/settings/account/move/1", "A finished move"],
  ["/new/settings/profile", "Profile settings"],
  ["/new/notifications", "Notification inbox"],
  ["/new/notifications/1", "Notification detail"],
  ["/new/settings/notifications", "Notification settings"],
  ["/new/help", "Help"],
  ["/new/help/got-paid", "A help article"],
  ["/new/help/contact", "Send us a message"],
  ["/new/settings/subscription", "Subscription settings"],
  ["/new/settings/import-templates", "Import templates"],
];
export function LoadingPreview() {
  const [path, setPath] = useState("/new/budget");
  return (
    <>
      <div className="nl-notice nl-loading-preview">
        <label>
          Loading preview{" "}
          <NativeSelect
            aria-label="Preview page"
            value={path}
            onChange={(e) => setPath(e.target.value)}
          >
            {views.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </label>
        <span>Local preview · real loading components</span>
        <Link
          href={
            path.includes("/1") || path.endsWith("/preview") ? "/new" : path
          }
          className="nl-secondary"
        >
          Exit preview →
        </Link>
      </div>
      {path === "/new/setup" ? <SetupShell><SetupBones /></SetupShell> : <PageSkeleton path={path} />}
    </>
  );
}
