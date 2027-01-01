import { ChartNoAxesCombined, Target } from "lucide-react";
import { navigationGroups } from "./navigation";

/** Decorative placeholders never impersonate money, progress, or usable controls. */
export function SkeletonLine({
  width = "100%",
  height = 12,
  className = "",
}: {
  width?: string | number;
  height?: number | string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`nl-skeleton ${className}`}
      style={{ width, height }}
    />
  );
}

export function HomeHeading() {
  return (
    <div className="nl-page-heading">
      <h1>Budget overview</h1>
    </div>
  );
}

export function HomeRowsSkeleton({ label, rows = 2, accounts = false }: { label: string; rows?: number; accounts?: boolean }) {
  return (
    <div role="status" aria-label={label} className="nl-home-rows">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden="true" className="nl-home-placeholder-row">
          {accounts ? (
            <span className="nl-skeleton-copy" style={{ width: i % 2 ? "45%" : "35%" }}>
              <SkeletonLine />
              <SkeletonLine width="65%" height={10} />
            </span>
          ) : (
            <SkeletonLine width={i % 2 ? "45%" : "35%"} />
          )}
          <SkeletonLine width={65} />
        </div>
      ))}
    </div>
  );
}

export function HomeStatusSkeleton() {
  return (
    <div className="nl-home-status-now" role="status" aria-label="Checking whether you’re caught up">
      <SkeletonLine width={34} height={34} />
      <div className="nl-skeleton-copy" aria-hidden="true">
        <SkeletonLine width={170} height={16} />
        <SkeletonLine width="min(280px, 100%)" />
      </div>
    </div>
  );
}

export function HomeEnvelopesSkeleton() {
  return (
    <div role="status" aria-label="Loading the envelopes you use most" className="nl-home-lines">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} aria-hidden="true" className="nl-home-line">
          <span className="nl-home-line-name"><SkeletonLine width={`${45 + (i % 3) * 12}%`} /></span>
          <span className="nl-home-line-month"><SkeletonLine width={60} /></span>
          <span className="nl-home-line-balance"><SkeletonLine width={65} /></span>
        </div>
      ))}
    </div>
  );
}

export function HomeOwnedSkeleton() {
  return (
    <div role="status" aria-label="Loading your assets and loans">
      {[0, 1, 2].map((i) => (
        <div key={i} aria-hidden="true" className="nl-home-owned-group nl-home-owned-head">
          <SkeletonLine width={36} height={36} className="nl-skeleton-emblem" />
          <span className="nl-skeleton-copy">
            <SkeletonLine width={`${55 + (i % 2) * 20}%`} />
            <SkeletonLine width="40%" height={10} />
          </span>
          <SkeletonLine width={80} />
        </div>
      ))}
    </div>
  );
}

export function HomeWorthSkeleton() {
  return (
    <div
      className="nl-skeleton-worth"
      role="status"
      aria-label="Loading your net worth"
    >
      <SkeletonLine width="72%" height={32} />
      <SkeletonLine width="92%" />
    </div>
  );
}

export function HomeInsightsSkeleton() {
  return (
    <ul role="status" aria-label="Comparing your spending">
      {[0, 1].map((i) => (
        <li key={i} aria-hidden="true">
          <SkeletonLine width={32} height={32} className="nl-skeleton-emblem" />
          <span className="nl-skeleton-copy">
            <SkeletonLine width={`${50 + i * 12}%`} height={14} />
            <SkeletonLine width="92%" />
            <SkeletonLine width={95} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function HomeGoalsSkeleton() {
  return (
    <ul role="status" aria-label="Loading your goals">
      {[0, 1].map((i) => (
        <li key={i} aria-hidden="true">
          <SkeletonLine width={`${45 + i * 15}%`} height={14} />
          <SkeletonLine width="60%" />
          <SkeletonLine height={7} className="nl-home-goal-bar" />
          <SkeletonLine width="85%" />
        </li>
      ))}
    </ul>
  );
}

interface HomeCards {
  showNetWorth?: boolean;
  showGoals?: boolean;
}

export function HomeSkeletonContent({ showNetWorth = false, showGoals = false }: HomeCards) {
  return (
    <div role="status" aria-label="Loading your dashboard">
      <div className="nl-home-layout" aria-hidden="true">
        <section className="nl-panel nl-home-status"><HomeStatusSkeleton /></section>
        <div className="nl-home-column">
          <section className="nl-panel nl-home-available">
            <h2>Available to save</h2>
            <div className="nl-big-number">
              <SkeletonLine width={180} height={36} />
            </div>
            <dl className="nl-home-totals">
              {["In your accounts", "Owed on cards", "In envelopes"].map((label) => (
                <div key={label}><dt>{label}</dt><dd><SkeletonLine width={75} /></dd></div>
              ))}
            </dl>
          </section>
          <section className="nl-panel nl-home-envelopes">
            <h2>Your envelopes</h2>
            <SkeletonLine height={42} className="nl-home-find" />
            <HomeEnvelopesSkeleton />
          </section>
          <section className="nl-panel nl-home-insights">
            <h2>What stands out</h2>
            <HomeInsightsSkeleton />
          </section>
        </div>
        <div className="nl-home-column">
          {showNetWorth && (
            <section className="nl-panel nl-worth-card">
              <h2 className="nl-icon-heading">
                <ChartNoAxesCombined size={21} />
                Your net worth
              </h2>
              <HomeWorthSkeleton />
            </section>
          )}
          <section className="nl-panel nl-home-accounts">
            <h2>Account balances</h2>
            <HomeRowsSkeleton label="Loading included balances" accounts />
          </section>
          {showGoals && (
            <section className="nl-panel nl-home-goals">
              <h2 className="nl-icon-heading"><Target size={20} /> Goals</h2>
              <HomeGoalsSkeleton />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export function HomeSkeleton(cards: HomeCards) {
  return (
    <>
      <HomeHeading />
      <HomeSkeletonContent {...cards} />
    </>
  );
}

/** Holds a menu item's place, at the same height as the real one. */
export function NavigationBlank() {
  return (
    <li aria-hidden="true" className="nl-nav-blank">
      <SkeletonLine width={18} height={18} />
      <SkeletonLine width="55%" />
    </li>
  );
}

/** Shown during account selection checks; no budget data or providers mount early. */
export function HomeLoadingShell({ children }: { children?: React.ReactNode }) {
  return (
    <div className="new-look nl-shell">
      <aside className="nl-sidebar" aria-hidden="true">
        <div className="nl-brand nl-skeleton-brand">
          <SkeletonLine width={30} height={30} />
          <SkeletonLine width={116} height={18} />
        </div>
        <div className="nl-nav">
          {navigationGroups.map(({ label, links }) => (
            <div key={label ?? "start"} className="nl-nav-group">
              {label && <p>{label}</p>}
              <ul>{links.map(({ href }) => <NavigationBlank key={href} />)}</ul>
            </div>
          ))}
        </div>
      </aside>
      <div className="nl-workspace">
        <header className="nl-topbar" aria-hidden="true">
          <SkeletonLine width={128} />
          <SkeletonLine width={96} height={28} />
        </header>
        <main className="nl-main">{children ?? <HomeSkeleton />}</main>
      </div>
    </div>
  );
}
