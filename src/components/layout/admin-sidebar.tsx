"use client"

import * as React from "react"
import { usePathname, useRouter } from "next/navigation"
import {
  LayoutDashboard,
  Store,
  Settings,
  Shield,
  Bell,
  MessageSquare,
  Link2,
  Users,
  BookOpen,
  Sparkles,
  KeyRound,
  ChartNoAxesCombined,
} from "lucide-react"

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarHeader,
  SidebarFooter,
  useSidebar,
} from "@/components/ui/sidebar"
import { AccountSwitcher } from "@/components/layout/account-switcher"
import { UserMenu } from "@/components/layout/user-menu"
import { cn } from "@/lib/utils"

const adminNavigationItems = [
  { label: "Dashboard", path: "/admin", icon: LayoutDashboard },
  { label: "Users", path: "/admin/users", icon: Users },
  { label: "How people use it", path: "/admin/usage", icon: ChartNoAxesCombined },
  { label: "Help Feedback", path: "/admin/help-feedback", icon: BookOpen },
  { label: "New Look Feedback", path: "/admin/interface-feedback", icon: BookOpen },
  { label: "Notifications", path: "/admin/notifications", icon: Bell },
  { label: "API Keys", path: "/admin/api-keys", icon: KeyRound },
  { label: "Settings", path: "/admin/settings", icon: Settings },
]

const merchantNavigationItems = [
  { label: "Global Merchants", path: "/admin/merchants", icon: Store },
  { label: "AI Merchant Suggestions", path: "/admin/merchant-suggestions", icon: Sparkles },
  { label: "Merchant Recommendations", path: "/admin/merchant-recommendations", icon: MessageSquare },
  { label: "Merchant Patterns", path: "/admin/merchant-patterns", icon: Link2 },
]

export function AdminSidebar() {
  const pathname = usePathname()
  const router = useRouter()
  const { state, isMobile, setOpenMobile } = useSidebar()

  const isActive = (path: string) => {
    if (path === "/admin") {
      return pathname === "/admin"
    }
    return pathname === path || pathname.startsWith(path + "/")
  }

  const handleNavigation = (path: string) => {
    router.push(path)
    if (isMobile) {
      setOpenMobile(false)
    }
  }

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <AccountSwitcher />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Admin</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {adminNavigationItems.map((item) => (
                <SidebarMenuItem key={item.path}>
                  <SidebarMenuButton
                    onClick={() => handleNavigation(item.path)}
                    isActive={isActive(item.path)}
                    tooltip={item.label}
                  >
                    <item.icon />
                    <span>{item.label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Merchants</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {merchantNavigationItems.map((item) => (
                <SidebarMenuItem key={item.path}>
                  <SidebarMenuButton
                    onClick={() => handleNavigation(item.path)}
                    isActive={isActive(item.path)}
                    tooltip={item.label}
                  >
                    <item.icon />
                    <span>{item.label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
          <Shield className="h-4 w-4" />
          <span className={cn(state === "collapsed" && "hidden")}>
            Admin Mode
          </span>
        </div>
        <UserMenu />
      </SidebarFooter>
    </Sidebar>
  )
}
