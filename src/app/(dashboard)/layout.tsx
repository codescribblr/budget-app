"use client"
import { PageSkeleton } from "@/components/new-look/page-skeleton";

import { usePathname } from "next/navigation"
import { AppLayout } from "@/components/layout/app-layout"
import { FeatureProvider } from "@/contexts/FeatureContext"
import { AccountSelectionGuard } from "@/components/account-selection/AccountSelectionGuard"
import { SetupGate } from "@/components/setup/setup-gate"
import { SetupBones, SetupShell } from "@/components/setup/setup-shell"
import { NewLookLayout } from "@/components/new-look/new-look-layout"
import { HomeLoadingShell } from "@/components/new-look/home-skeleton"
import { UsageTracker } from "@/components/usage/usage-tracker"

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const pathname = usePathname()
  
  // Account selection page has its own layout, skip AppLayout and AccountSelectionGuard
  if (pathname === '/account-selection') {
    return (
      <FeatureProvider>
        {children}
      </FeatureProvider>
    )
  }

  // Setup is a focused, full-page flow: no sidebar and no budget snapshot to wait for.
  if (pathname === '/new/setup') {
    return (
      <FeatureProvider>
        <AccountSelectionGuard checkingFallback={<SetupShell><SetupBones /></SetupShell>}>
          <UsageTracker />
          {children}
        </AccountSelectionGuard>
      </FeatureProvider>
    )
  }

  const modern = pathname === '/new' || pathname.startsWith('/new/')
  const Layout = modern ? NewLookLayout : AppLayout

  return (
    <FeatureProvider>
      <AccountSelectionGuard checkingFallback={modern ? <HomeLoadingShell><PageSkeleton /></HomeLoadingShell> : undefined}>
        <UsageTracker />
        <Layout>
          {!modern && <SetupGate />}
          {children}
        </Layout>
      </AccountSelectionGuard>
    </FeatureProvider>
  )
}


