import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageSkeleton } from "@/components/new-look/page-skeleton";
import { SubscriptionsProvider } from "@/components/new-look/subscriptions/data";
import { showSubscriptions } from "@/lib/recurring-charges/release";

export default function Layout({ children }: { children: React.ReactNode }) {
  if (!showSubscriptions) notFound();
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SubscriptionsProvider>{children}</SubscriptionsProvider>
    </Suspense>
  );
}
