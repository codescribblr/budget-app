"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Menu } from "lucide-react";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AdminSidebar, adminTitle } from "./admin-sidebar";
import { ThemeToggle } from "./theme-toggle";
import { SubscriptionProvider } from "@/contexts/SubscriptionContext";
import { NotificationProvider } from "@/components/new-look/notifications/provider";
import { NotificationBell } from "@/components/new-look/notifications/bell";
import { BudgetSwitcher } from "@/components/new-look/budgets/switcher";
import "@/components/new-look/new-look.css";
import "@/components/new-look/notifications/notifications.css";
import "@/components/new-look/popup-layout.css";
import "@/components/admin/reports/admin.css";

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const title = adminTitle(usePathname());
  const [menu, setMenu] = useState(false);
  const [mobile, setMobile] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const size = window.matchMedia("(max-width: 700px)");
    const resize = () => {
      setMobile(size.matches);
      if (!size.matches) setMenu(false);
    };
    resize();
    size.addEventListener("change", resize);
    return () => size.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    if (menu) sidebar.current?.querySelector("button")?.focus();
  }, [menu]);
  function close() {
    if (!menu) return;
    setMenu(false);
    requestAnimationFrame(() => opener.current?.focus());
  }
  return (
    <SubscriptionProvider>
      <SidebarProvider open={true}>
        <div className="new-look nl-shell ar-shell">
          <a className="nl-skip" href="#admin-main">Skip to content</a>
          {menu && <button className="nl-scrim" aria-label="Close navigation overlay" tabIndex={-1} onClick={close} />}
          <aside ref={sidebar} id="admin-nav" className={"nl-sidebar" + (menu ? " is-open" : "")}
            inert={mobile && !menu} aria-label="Admin navigation"
            onKeyDown={event => {
              if (!menu || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
              if (event.key === "Escape") close();
              if (event.key !== "Tab") return;
              const items = [...event.currentTarget.querySelectorAll<HTMLElement>("a[href],button:not(:disabled)")].filter(el => el.offsetParent);
              const first = items[0], last = items.at(-1);
              if (document.activeElement === (event.shiftKey ? first : last)) {
                event.preventDefault();
                (event.shiftKey ? last : first)?.focus();
              }
            }}>
            <AdminSidebar close={close} />
          </aside>
          <div className="nl-workspace" inert={menu}>
            <NotificationProvider>
              <header className="nl-topbar">
                <button ref={opener} className="nl-menu-toggle" aria-label="Open navigation" aria-controls="admin-nav"
                  aria-expanded={menu} onClick={() => setMenu(true)}><Menu size={21} /></button>
                <BudgetSwitcher admin compact="phone" />
                <span className="nl-breadcrumb"><b>Jarback Admin</b><span>/</span>{title}</span>
                <div className="nl-top-actions">
                  <NotificationBell />
                  <ThemeToggle />
                </div>
              </header>
              <main className="nl-main" id="admin-main">{children}</main>
            </NotificationProvider>
          </div>
        </div>
      </SidebarProvider>
    </SubscriptionProvider>
  );
}
