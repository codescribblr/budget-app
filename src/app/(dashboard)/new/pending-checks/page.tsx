import { PageSkeleton } from "@/components/new-look/page-skeleton";
import { Suspense } from "react";
import { GuidedPendingChecks } from "@/components/new-look/pending-checks";
export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <GuidedPendingChecks />
    </Suspense>
  );
}
