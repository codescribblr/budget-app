import type { ReactNode } from "react";
import { SkeletonLine } from "../home-skeleton";

/** Placeholders sit in the real pages' own boxes, so nothing jumps when data arrives. */
const times = (count: number, row: (i: number) => ReactNode) => Array.from({ length: count }, (_, i) => <li key={i}>{row(i)}</li>);
const Toolbar = ({ children }: { children?: ReactNode }) => <div className="nl-toolbar nl-tags-toolbar"><SkeletonLine width="min(340px, 100%)" height={40} />{children}</div>;

export function TagsSkeleton() {
  return (
    <div>
      <Toolbar><SkeletonLine width={200} height={40} /><SkeletonLine width={140} height={40} /></Toolbar>
      <div className="nl-tags-together"><SkeletonLine width="min(320px, 80%)" height={16} /></div>
      <ul className="nl-list nl-tags-list">
        {times(6, (i) => (
          <div className="nl-tags-row">
            <span className="nl-tags-about nl-skeleton-copy"><SkeletonLine width={`${44 + (i % 3) * 14}%`} height={16} /><SkeletonLine width="60%" height={12} /></span>
            <span className="nl-tags-mostly"><SkeletonLine width="70%" height={12} /></span>
            <span className="nl-tags-cost"><SkeletonLine width={82} height={18} /></span>
            <span className="nl-tags-bar" />
          </div>
        ))}
      </ul>
    </div>
  );
}

export function TagDetailSkeleton() {
  return (
    <div>
      <div className="nl-toolbar"><SkeletonLine width="min(340px, 100%)" height={40} /></div>
      <div className="nl-two-column nl-tags-detail">
        <div className="nl-tags-stack">
          <section className="nl-panel nl-tags-total">
            <div className="nl-skeleton-copy"><p>It cost</p><SkeletonLine width={170} height={40} /></div>
            <div className="nl-skeleton-copy" style={{ width: 250 }}><SkeletonLine height={14} /><SkeletonLine height={14} /><SkeletonLine height={14} /></div>
            <figure className="nl-tags-time"><SkeletonLine height={120} /></figure>
          </section>
          <section className="nl-panel">
            <h2>Which envelopes paid</h2>
            <ul className="nl-tags-envelopes">{times(4, (i) => <div className="nl-skeleton-copy" style={{ padding: "12px 0" }}><SkeletonLine width={`${30 + (i % 2) * 14}%`} height={14} /><SkeletonLine width={`${90 - i * 20}%`} height={8} /></div>)}</ul>
          </section>
        </div>
        <aside className="nl-tags-stack">
          <section className="nl-panel nl-skeleton-copy"><h2>Automatic tagging</h2><SkeletonLine /><SkeletonLine width="60%" /></section>
        </aside>
      </div>
    </div>
  );
}

export function CompareTagsSkeleton() {
  return (
    <div>
      <Toolbar><SkeletonLine width={140} height={40} /></Toolbar>
      <ul className="nl-tags-cards">{[0, 1].map((i) => <li key={i} className="nl-panel nl-skeleton-copy"><SkeletonLine width="50%" height={16} /><SkeletonLine width={130} height={28} /><SkeletonLine width="70%" height={12} /></li>)}</ul>
      <section className="nl-panel nl-skeleton-copy"><h2>Envelope by envelope</h2>{[0, 1, 2, 3, 4, 5].map((i) => <SkeletonLine key={i} width={`${88 - i * 11}%`} height={14} />)}</section>
    </div>
  );
}

export function TagRulesSkeleton() {
  return (
    <ul className="nl-list nl-tags-rules">
      {times(5, (i) => (
        <>
          <SkeletonLine width={42} height={24} className="nl-skeleton-pill" />
          <div className="nl-skeleton-copy"><SkeletonLine width={`${52 + (i % 3) * 11}%`} height={15} /><SkeletonLine width="34%" height={12} /></div>
        </>
      ))}
    </ul>
  );
}
