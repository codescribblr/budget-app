import { Suspense } from "react";
import { PageSkeleton } from "@/components/new-look/page-skeleton";
import { SubscriptionsProvider } from "@/components/new-look/subscriptions/data";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SubscriptionsProvider>{children}</SubscriptionsProvider>
    </Suspense>
  );
}
