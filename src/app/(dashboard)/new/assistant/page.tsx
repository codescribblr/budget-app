import { Suspense } from "react";
import { PageSkeleton } from "@/components/new-look/page-skeleton";
import { AssistantPage } from "@/components/new-look/assistant/workspace";

export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton view="assistant" />}>
      <AssistantPage />
    </Suspense>
  );
}
