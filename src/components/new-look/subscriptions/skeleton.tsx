import type { ReactNode } from "react";
import { SkeletonLine } from "../home-skeleton";

/** Placeholders sit in the real pages' own boxes, so nothing jumps when data arrives. */
const times = (count: number, row: (i: number) => ReactNode) => Array.from({ length: count }, (_, i) => <li key={i}>{row(i)}</li>);

function Row({ i }: { i: number }) {
  return (
    <div className="nl-subs-row">
      <SkeletonLine width={36} height={36} />
      <span className="nl-subs-name nl-skeleton-copy">
        <SkeletonLine width={`${40 + (i % 3) * 12}%`} height={15} />
        <SkeletonLine width="34%" height={11} />
      </span>
      <span className="nl-skeleton-copy" style={{ alignItems: "flex-end" }}>
        <SkeletonLine width={62} height={15} />
        <SkeletonLine width={70} height={11} />
      </span>
    </div>
  );
}
function Switches({ title, count }: { title: string; count: number }) {
  return (
    <section className="nl-panel">
      <h2>{title}</h2>
      {Array.from({ length: count }, (_, i) => (
        <div className="nl-subs-switch" key={i}>
          <label>
            <span className="nl-skeleton-copy" style={{ flex: 1 }}>
              <SkeletonLine width="62%" height={14} />
              <SkeletonLine width="40%" height={10} />
            </span>
            <SkeletonLine width={32} height={18} className="nl-skeleton-pill" />
          </label>
        </div>
      ))}
    </section>
  );
}

export function SubscriptionsSkeleton() {
  return (
    <div>
      <div className="nl-stat-grid">
        {["Subscriptions", "Bills", "Next 2 weeks"].map((label) => (
          <section className="nl-panel nl-subs-total" key={label}>
            <p>{label}</p>
            <div className="nl-skeleton-copy"><SkeletonLine width={150} height={26} /><SkeletonLine width={90} /></div>
          </section>
        ))}
      </div>
      <div className="nl-toolbar"><SkeletonLine width={230} height={36} /><SkeletonLine width={180} height={36} /></div>
      <ul className="nl-list nl-subs-list">{times(8, (i) => <Row i={i} />)}</ul>
    </div>
  );
}

export function SubscriptionDetailSkeleton() {
  return (
    <div className="nl-two-column">
      <div className="nl-subs-stack">
        <section className="nl-panel nl-subs-next">
          <div className="nl-skeleton-copy"><p>Next charge</p><SkeletonLine width={150} height={36} /><SkeletonLine width={170} height={14} /></div>
          <div className="nl-skeleton-copy" style={{ width: 240 }}><SkeletonLine height={14} /><SkeletonLine height={14} /><SkeletonLine height={14} /></div>
        </section>
        <section className="nl-panel">
          <h2>What you’ve paid</h2>
          <SkeletonLine height={176} />
          <ul className="nl-subs-payments">{times(6, () => <><SkeletonLine width={110} height={14} /><span /><SkeletonLine width={64} height={14} /></>)}</ul>
        </section>
      </div>
      <aside className="nl-subs-stack">
        <Switches title="Tell me" count={3} />
        <section className="nl-panel nl-skeleton-copy"><h2>Why it’s here</h2><SkeletonLine /><SkeletonLine width="70%" /></section>
      </aside>
    </div>
  );
}

export function SubscriptionMessageSkeleton() {
  return (
    <div className="nl-two-column">
      <div className="nl-subs-stack"><Switches title="In your roundup" count={5} /></div>
      <aside className="nl-subs-stack"><Switches title="Or turn off all of them" count={1} /></aside>
    </div>
  );
}

export function SubscriptionAlertsSkeleton() {
  return (
    <div className="nl-two-column">
      <div className="nl-subs-stack"><Switches title="What to tell me" count={3} /></div>
      <aside className="nl-subs-stack"><Switches title="Where to tell me" count={2} /></aside>
    </div>
  );
}
