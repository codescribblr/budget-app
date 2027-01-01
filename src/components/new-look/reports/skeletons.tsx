import { SkeletonLine } from "../home-skeleton";

const Lines = ({ count, width = "60%" }: { count: number; width?: string }) => (
  <>{Array.from({ length: count }, (_, i) => (
    <div className="nl-skeleton-record" key={i}>
      <div className="nl-skeleton-copy"><SkeletonLine width={i % 2 ? width : "42%"} height={16} /><SkeletonLine width="75%" height={10} /></div>
      <div><SkeletonLine width={84} height={16} /><SkeletonLine width={110} height={10} /></div>
    </div>
  ))}</>
);
const Bars = ({ label }: { label: string }) => (
  <div className="nl-bars">
    <p className="nl-bars-readout"><strong>{label}</strong><SkeletonLine width={110} height={14} /></p>
    <div className="nl-bars-plot"><SkeletonLine width="100%" height="100%" /></div>
  </div>
);
const Answer = ({ eyebrow, chart }: { eyebrow: string; chart: string }) => (
  <section className="nl-review-hero nl-report-answer">
    <div className="nl-skeleton-copy"><p className="nl-eyebrow">{eyebrow}</p><SkeletonLine width={200} height={44} /><SkeletonLine width="80%" height={22} /><SkeletonLine width="92%" /><SkeletonLine width="64%" /></div>
    <Bars label={chart} />
  </section>
);

const Controls = ({ widths }: { widths: number[] }) => <div className="nl-report-controls">{widths.map((width, i) => <SkeletonLine key={i} width={width} height={42} />)}</div>;

export function VerdictSkeleton() {
  return <div className="nl-review-comparison"><div className="nl-skeleton-copy"><SkeletonLine width="70%" height={28} /><SkeletonLine width="88%" /><SkeletonLine width="94%" height={10} /></div></div>;
}
export function PaceSkeleton() {
  return (
    <section className="nl-panel nl-pace">
      <div><h2>How this month is adding up</h2><div className="nl-pace-chart"><SkeletonLine width="100%" height="100%" /></div></div>
      <div className="nl-pace-lists"><section><h3>Ahead of usual</h3><Lines count={3} /></section></div>
    </section>
  );
}
export function SpendingSkeleton({ pace = true }: { pace?: boolean }) {
  return (
    <>
      <section className="nl-review-hero">
        <div className="nl-skeleton-copy"><p className="nl-eyebrow">Spent</p><SkeletonLine width={220} height={46} /><SkeletonLine width={170} /><SkeletonLine width={240} /></div>
        <VerdictSkeleton />
      </section>
      {pace && <PaceSkeleton />}
      <section className="nl-panel"><h2>Where did the money go?</h2><Lines count={5} /></section>
    </>
  );
}
export function TrendsSkeleton() {
  return <><Controls widths={[228, 180, 180]} /><Answer eyebrow="An average month" chart="Each month" /><section className="nl-panel"><h2>Costing more</h2><Lines count={4} /></section><section className="nl-panel"><h2>Costing less</h2><Lines count={3} /></section></>;
}
export function PlanSkeleton() {
  return <><Controls widths={[262]} /><Answer eyebrow="Everyday envelopes" chart="Each month" /><section className="nl-panel"><h2>Amounts worth changing</h2><Lines count={4} width="52%" /></section><section className="nl-panel"><h2>Yearly costs</h2><Lines count={2} /></section></>;
}
export function EnvelopeSkeleton() {
  return <><Controls widths={[240, 268]} /><Answer eyebrow="A typical month" chart="Each month" /><div className="nl-envelope-grid"><section className="nl-panel"><h2>Where it goes</h2><Lines count={5} /></section><div><section className="nl-panel"><h2>What stands out</h2><Lines count={2} /></section><section className="nl-panel"><h2>A typical purchase</h2><Lines count={2} /></section></div></div></>;
}
