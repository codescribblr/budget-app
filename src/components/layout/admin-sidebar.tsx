"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Store, Settings, Shield, Bell, MessageSquare, Link2, Users,
  BookOpen, Sparkles, KeyRound, ChartNoAxesCombined, TestTube, ArrowLeft, X, Lightbulb,
} from "lucide-react";
import { UserMenu } from "./user-menu";

const groups = [
  { label: "Insights", items: [
    { label: "Reports", href: "/admin", icon: LayoutDashboard },
    { label: "Users", href: "/admin/users", icon: Users },
    { label: "Usage details", href: "/admin/usage", icon: ChartNoAxesCombined },
    { label: "Help feedback", href: "/admin/help-feedback", icon: BookOpen },
    { label: "New look feedback", href: "/admin/interface-feedback", icon: MessageSquare },
  ] },
  { label: "Management", items: [
    { label: "Notifications", href: "/admin/notifications", icon: Bell },
    { label: "API keys", href: "/admin/api-keys", icon: KeyRound },
    { label: "Settings", href: "/admin/settings", icon: Settings },
  ] },
  { label: "Merchants", items: [
    { label: "Global merchants", href: "/admin/merchants", icon: Store },
    { label: "AI suggestions", href: "/admin/merchant-suggestions", icon: Sparkles },
    { label: "Recommendations", href: "/admin/merchant-recommendations", icon: Lightbulb },
    { label: "Patterns", href: "/admin/merchant-patterns", icon: Link2 },
  ] },
  { label: "Testing", items: [
    { label: "Recurring analysis", href: "/admin/test/recurring-analysis", icon: TestTube },
    { label: "Notification tests", href: "/admin/test/notifications", icon: Bell },
  ] },
];

export function adminTitle(path: string) {
  return groups.flatMap(group => group.items).find(({ href }) =>
    path === href || (href !== "/admin" && path.startsWith(href + "/")))?.label;
}

export function AdminSidebar({ close }: { close: () => void }) {
  const title = adminTitle(usePathname());
  return <>
    <div className="nl-brand">
      <Link href="/admin" onClick={close}><Shield size={19} /> Jarback Admin</Link>
      <button className="nl-mobile-close" aria-label="Close navigation" onClick={close}><X size={20} /></button>
    </div>
    {groups.map(group => <div key={group.label}>
      <p className="nl-eyebrow nl-nav-label">{group.label}</p>
      <nav aria-label={group.label}>
        {group.items.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} prefetch={false} className={title === label ? "active" : ""}
            aria-current={title === label ? "page" : undefined} onClick={close}>
            <Icon size={17} />{label}
          </Link>
        ))}
      </nav>
    </div>)}
    <div className="nl-sidebar-bottom">
      <Link href="/new"><ArrowLeft size={17} /> Back to budget</Link>
      <UserMenu />
    </div>
  </>;
}
