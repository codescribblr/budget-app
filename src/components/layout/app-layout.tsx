"use client"

import { SidebarProvider, SidebarInset, SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { AppSidebar } from "@/components/layout/app-sidebar"
import { CommandPalette } from "@/components/layout/command-palette"
import { CommandPaletteTrigger } from "@/components/layout/command-palette-trigger"
import { ThemeToggle } from "@/components/layout/theme-toggle"
import { SubscriptionProvider } from "@/contexts/SubscriptionContext"
import { NotificationCenter } from "@/components/notifications/NotificationCenter"
import { SubscriptionBanner } from "@/components/subscription/SubscriptionBanner"
import { InterfaceSwitch } from "@/components/new-look/interface-switch"
import { MoveNotice } from "@/components/new-look/budgets/move/running"

export function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SubscriptionProvider>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset className="min-w-0">
          <header className="flex h-16 shrink-0 items-center gap-2 border-b px-4">
            <SidebarTrigger className="-ml-1" />
            <Separator orientation="vertical" className="mr-2 h-4" />
            <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-3 justify-end">
              <InterfaceSwitch target="new" />
              <CommandPaletteTrigger />
              <NotificationCenter />
              <ThemeToggle />
            </div>
          </header>
          <main className="flex flex-1 flex-col gap-4 p-4 md:p-6 min-h-0 overflow-hidden">
            <SubscriptionBanner />
            {children}
          </main>
        </SidebarInset>
        <CommandPalette />
        <MoveNotice />
      </SidebarProvider>
    </SubscriptionProvider>
  )
}


