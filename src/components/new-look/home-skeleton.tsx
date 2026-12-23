import { CalendarDays, ChartNoAxesCombined } from "lucide-react";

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

export function HomeRowsSkeleton({ label, accounts = false }: { label: string; accounts?: boolean }) {
  return (
    <div role="status" aria-label={label} className="nl-home-rows">
      {[0, 1].map((i) => (
        <div key={i} aria-hidden="true" className="nl-home-placeholder-row">
          {accounts ? (
            <span className="nl-skeleton-copy" style={{ width: i ? "45%" : "35%" }}>
              <SkeletonLine />
              <SkeletonLine width="65%" height={10} />
            </span>
          ) : (
            <SkeletonLine width={i ? "45%" : "35%"} />
          )}
          <SkeletonLine width={65} />
        </div>
      ))}
    </div>
  );
}

export function CheckinStepsSkeleton() {
  return (
    <div
      className="nl-home-checkin-status"
      role="status"
      aria-label="Loading check-in progress"
    >
      <div>
        <SkeletonLine width={95} height={14} />
        <br />
        <SkeletonLine width={135} height={10} />
      </div>
      <SkeletonLine width={120} height={36} />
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

export function HomeSkeletonContent({
  showNetWorth = false,
}: {
  showNetWorth?: boolean;
}) {
  return (
    <div role="status" aria-label="Loading your dashboard">
      <div className="nl-home-layout" aria-hidden="true">
        <section className="nl-panel nl-home-available">
          <h2>Available to save</h2>
          <div className="nl-big-number">
            <SkeletonLine width={180} height={36} />
          </div>
          <SkeletonLine width="60%" />
        </section>
        <section className="nl-panel nl-home-checkins">
          <h2>Check-ins</h2>
          <div className="nl-tabs nl-routine-tabs nl-skeleton-tabs">
            <span>Daily</span>
            <span>Weekly</span>
            <span>Monthly</span>
          </div>
          <CheckinStepsSkeleton />
        </section>
        <section className="nl-panel nl-home-attention">
          <h2>Envelopes needing attention</h2>
          <HomeRowsSkeleton label="Loading spending patterns" />
        </section>
        <section className="nl-panel nl-home-accounts">
          <h2>Account balances</h2>
          <HomeRowsSkeleton label="Loading included balances" accounts />
        </section>
        <div className="nl-home-plan">
          <section className="nl-panel">
            <h2 className="nl-icon-heading">
              <CalendarDays size={21} />
              Your monthly plan
            </h2>
            <dl className="nl-metrics">
              <div>
                <dt>Planned monthly funding</dt>
                <dd>
                  <SkeletonLine width={65} />
                </dd>
              </div>
              <div>
                <dt>Monthly net income</dt>
                <dd>
                  <SkeletonLine width={65} />
                </dd>
              </div>
            </dl>
            <SkeletonLine width={110} />
          </section>
          {showNetWorth && (
            <section className="nl-panel nl-worth-card">
              <h2 className="nl-icon-heading">
                <ChartNoAxesCombined size={21} />
                Your net worth
              </h2>
              <HomeWorthSkeleton />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export function HomeSkeleton({
  showNetWorth = false,
}: {
  showNetWorth?: boolean;
}) {
  return (
    <>
      <HomeHeading />
      <HomeSkeletonContent showNetWorth={showNetWorth} />
    </>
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
        <p className="nl-eyebrow nl-nav-label">Your budget</p>
        <div className="nl-skeleton-navigation">
          {Array.from({ length: 9 }, (_, i) => (
            <SkeletonLine key={i} width={`${60 + (i % 3) * 10}%`} height={18} />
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
