import { PageSkeleton } from "@/components/new-look/page-skeleton";
import { Suspense } from "react";
import { HistoryImport } from "@/components/new-look/history-import";

export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <HistoryImport />
    </Suspense>
  );
}
