import { SkeletonLine } from "../home-skeleton";
import { SkeletonRegion } from "../skeleton-sections";

export function InboxRowsSkeleton({ preview = false }: { preview?: boolean }) {
  return (
    <SkeletonRegion label="Loading notifications">
      <div className="nl-inbox-rows">
        {Array.from({ length: preview ? 3 : 5 }, (_, i) => (
          <div className="nl-message-placeholder" key={i}>
            <div className="nl-skeleton-copy">
              <SkeletonLine width="48%" height={16} />
              <SkeletonLine width="85%" />
              <SkeletonLine width="30%" height={11} />
            </div>
            <SkeletonLine width={20} height={20} />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

export function MessageSkeleton() {
  return (
    <SkeletonRegion label="Loading notification">
      <div className="nl-panel nl-skeleton-copy">
        <SkeletonLine width={100} /><SkeletonLine width="65%" height={28} /><SkeletonLine width="35%" />
        <SkeletonLine height={1} /><SkeletonLine /><SkeletonLine width="78%" /><SkeletonLine width="88%" />
      </div>
    </SkeletonRegion>
  );
}
