import { Suspense } from "react";
import { PageSkeleton } from "@/components/new-look/page-skeleton";
import { TagsProvider } from "@/components/new-look/tags/data";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TagsProvider>{children}</TagsProvider>
    </Suspense>
  );
}
