"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps, MouseEvent } from "react";
import "./reports.css";

export type ReportView = "spending" | "trends" | "plan" | "envelope" | "net-worth";
/** Changes to the address. Null takes one out. */
export type ReportParams = Record<string, string | null>;

const home = "/new/reports";
export const reportTabs: { view: ReportView; label: string }[] = [
  { view: "spending", label: "Spending review" },
  { view: "trends", label: "Trends" },
  { view: "plan", label: "Plan check" },
  { view: "envelope", label: "One envelope" },
  { view: "net-worth", label: "Net worth" },
];
const paramsFor = (view: ReportView): ReportParams => ({ view: view === "spending" ? null : view });
export const readView = (value: string | null): Exclude<ReportView, "net-worth"> =>
  value === "trends" || value === "plan" || value === "envelope" ? value : "spending";

export function reportUrl(changes: ReportParams, current = "") {
  const query = new URLSearchParams(current);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) query.delete(key);
    else query.set(key, value);
  }
  return `${home}${query.size ? `?${query}` : ""}`;
}

/** Changes the address without a trip to the server, so the view changes at once. */
export function changeReport(changes: ReportParams, { replace = false } = {}) {
  const url = reportUrl(changes, window.location.search);
  if (replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
}

/** A real link, so it also works in a new tab. Within Reports it keeps the other choices. */
export function ReportLink({ to, onClick, ...props }: { to: ReportParams } & Omit<ComponentProps<typeof Link>, "href">) {
  const here = usePathname() === home;
  return (
    <Link
      {...props}
      href={reportUrl(to)}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (!here || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        changeReport(to);
        window.scrollTo({ top: 0 });
      }}
    />
  );
}

export function ReportTabs({ current }: { current: ReportView }) {
  return (
    <nav className="nl-account-nav nl-report-tabs" aria-label="Report views">
      {reportTabs.map(({ view, label }) => {
        const active = view === current ? "page" : undefined;
        return view === "net-worth" ? (
          <Link key={view} href={`${home}/net-worth`} aria-current={active}>{label}</Link>
        ) : (
          <ReportLink key={view} to={paramsFor(view)} aria-current={active}>{label}</ReportLink>
        );
      })}
    </nav>
  );
}
