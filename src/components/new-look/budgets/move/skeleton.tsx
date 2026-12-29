import { SkeletonLine } from "../../home-skeleton";
import { SkeletonRegion } from "../../skeleton-sections";
import "./move.css";

const Rows = ({ title, count }: { title: string; count: number }) => (
  <div className="nl-move-group">
    <p className="nl-move-legend">{title}</p>
    <div className="nl-move-rows">
      {Array.from({ length: count }, (_, row) => (
        <div key={row} className="nl-move-row">
          <SkeletonLine width={18} height={18} />
          <SkeletonLine width={row % 2 ? "50%" : "38%"} height={14} />
          <SkeletonLine width={84} height={14} className="nl-move-amount" />
        </div>
      ))}
    </div>
  </div>
);

/** `budgets` is false when the two budgets are already on the page. */
export function ChooseSkeleton({ budgets = true }: { budgets?: boolean }) {
  return (
    <SkeletonRegion label="Loading what can move">
      {budgets && (
        <div className="nl-move-budgets">
          {["From", "To"].map((label) => <div key={label} className="nl-skeleton-copy"><span>{label}</span><SkeletonLine height={42} /></div>)}
        </div>
      )}
      <div className="nl-move-choose">
        <Rows title="Bank & cash accounts" count={3} />
        <Rows title="Credit cards" count={2} />
        <Rows title="Envelopes" count={5} />
      </div>
    </SkeletonRegion>
  );
}

export function CheckSkeleton() {
  return (
    <SkeletonRegion label="Working out what changes in both budgets">
      <div className="nl-move-check">
        <div className="nl-move-sums">
          {["Available to save", "Net worth"].map((title) => (
            <div key={title}>
              <p className="nl-move-legend">{title}</p>
              <div className="nl-panel nl-move-sum-lines">{[0, 1, 2, 3].map((row) => <SkeletonLine key={row} height={row ? 18 : 12} />)}</div>
            </div>
          ))}
        </div>
        <div className="nl-panel nl-skeleton-copy"><h2>What moves</h2>{[70, 55, 62].map((width) => <SkeletonLine key={width} width={`${width}%`} height={14} />)}</div>
        <div className="nl-panel nl-skeleton-copy"><h2>Good to know</h2>{[84, 72].map((width) => <SkeletonLine key={width} width={`${width}%`} height={14} />)}</div>
      </div>
    </SkeletonRegion>
  );
}

export function MovedSkeleton() {
  return (
    <SkeletonRegion label="Loading this move">
      <div className="nl-page-heading">
        <div className="nl-skeleton-copy"><SkeletonLine width={140} height={10} /><SkeletonLine width="min(320px, 80vw)" height={34} /><SkeletonLine width="min(460px, 80vw)" height={14} /><SkeletonLine width="min(220px, 50vw)" height={14} /></div>
        <SkeletonLine width={134} height={40} />
      </div>
      <div className="nl-move-check">
        {["What’s next", "What moved", "Undo"].map((title) => (
          <div key={title} className="nl-panel nl-skeleton-copy"><h2>{title}</h2><SkeletonLine width="80%" height={14} /><SkeletonLine width="60%" height={14} /></div>
        ))}
      </div>
    </SkeletonRegion>
  );
}
