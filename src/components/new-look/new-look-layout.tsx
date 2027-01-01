"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Menu,
  X,
  MessageSquare,
  CircleHelp,
  Compass,
  Settings,
} from "lucide-react";
import { SidebarProvider } from "@/components/ui/sidebar";
import { SubscriptionProvider } from "@/contexts/SubscriptionContext";
import { useFeatures } from "@/contexts/FeatureContext";
import { SubscriptionBanner } from "@/components/subscription/SubscriptionBanner";
import { useBudgets } from "@/hooks/use-budgets";
import { UserMenu } from "@/components/layout/user-menu";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { NotificationProvider } from "./notifications/provider";
import { NotificationBell } from "./notifications/bell";
import { InterfaceSwitch } from "./interface-switch";
import { MoneyRecovery } from "./money-recovery";
import { BudgetFreshness } from "./budget-freshness";
import { helpFrom } from "@/lib/help/moved";
import { UNAVAILABLE } from "@/lib/tab-budget";
import { MoveNotice } from "./budgets/move/running";
import { BudgetSwitcher } from "./budgets/switcher";
import { BudgetProvider, BudgetScope } from "./budget-context";
import { FeedbackDialog } from "./feedback-dialog";
import { FloatingAssistant } from "./assistant/workspace";
import { Tour } from "./tour/tour";
import { NavigationBlank } from "./home-skeleton";
import { findDestination, hasTool, navigation, navigationGroups } from "./navigation";
import { QuickSearch } from "./search/quick-search";
import { usePopupViewport } from "./use-popup-viewport";
import "./new-look.css";
import "./assistant/assistant.css";
import "./planning.css";
import "./envelope-planner/planner.css";
import "./housekeeping.css";
import "./cash-accounts.css";
import "./holdings.css";
import "./subscriptions/subscriptions.css";
import "./tags/tags.css";
import "./search/search.css";
import "./retirement/retirement.css";
import "./notifications/notifications.css";
import "./popup-layout.css";

export function NewLookLayout({ children }: { children: React.ReactNode }) {
  usePopupViewport();
  const pathname = usePathname();
  const [menu, setMenu] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const [mobile, setMobile] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 700px)");
    const update = () => {
      setMobile(query.matches);
      if (!query.matches) setMenu(false);
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (mobile && menu)
      sidebarRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [mobile, menu]);
  function closeMenu() {
    setMenu(false);
    requestAnimationFrame(() => menuRef.current?.focus());
  }
  const features = useFeatures();
  const { current } = useBudgets();
  const assistantEnabled = hasTool(["ai_chat"], features);
  // Until we know which tools are on, a page that needs one keeps its place, so nothing moves under a click.
  const waiting = features.loading;
  const groups = navigationGroups
    .map(({ label, links }) => ({ label, links: links.filter(({ needs }) => (waiting && needs) || hasTool(needs, features)) }))
    .filter(({ links }) => links.length);
  const activeLink = findDestination(groups.flatMap(({ links }) => links), pathname);
  const pageName = pathname.startsWith("/new/settings") ? "Settings"
    : pathname.startsWith("/new/notifications") ? "Notifications"
    : pathname.startsWith("/new/help") ? "Help"
    : pathname === UNAVAILABLE ? "Your budgets"
    : findDestination(navigation, pathname)?.label ?? "New look";
  return (
    <SubscriptionProvider>
      <SidebarProvider open={true}>
        <BudgetProvider>
          <div className="new-look nl-shell">
            <a className="nl-skip" href="#new-look-main">
              Skip to content
            </a>
            {menu && (
              <button
                className="nl-scrim"
                aria-label="Close navigation overlay"
                tabIndex={-1}
                onClick={closeMenu}
              />
            )}
            <aside
              id="new-look-navigation"
              ref={sidebarRef}
              inert={mobile && !menu}
              className={`nl-sidebar ${menu ? "is-open" : ""}`}
              aria-label="Main navigation"
              onKeyDown={(event) => {
                if (
                  !mobile ||
                  !menu ||
                  event.defaultPrevented ||
                  !event.currentTarget.contains(event.target as Node)
                )
                  return;
                if (event.key === "Escape") {
                  event.preventDefault();
                  closeMenu();
                }
                if (event.key === "Tab") {
                  const elements = [
                    ...event.currentTarget.querySelectorAll<HTMLElement>(
                      "a[href],button:not([disabled])",
                    ),
                  ].filter((el) => el.offsetParent !== null);
                  const first = elements[0],
                    last = elements[elements.length - 1];
                  if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last?.focus();
                  } else if (
                    !event.shiftKey &&
                    document.activeElement === last
                  ) {
                    event.preventDefault();
                    first?.focus();
                  }
                }
              }}
            >
              <div className="nl-brand">
                <BudgetSwitcher onNavigate={() => setMenu(false)} />
                <button
                  className="nl-mobile-close"
                  aria-label="Close navigation"
                  onClick={closeMenu}
                >
                  <X size={20} />
                </button>
              </div>
              <nav className="nl-nav" aria-busy={waiting}>
                {groups.map(({ label, links }, at) => (
                  <div key={label ?? "start"} className="nl-nav-group">
                    {label && <p id={`nl-nav-${at}`}>{label}</p>}
                    <ul role="list" aria-labelledby={label && `nl-nav-${at}`}>
                      {links.map(({ href, label, icon: Icon, needs }) => waiting && needs ? <NavigationBlank key={href} /> : (
                        <li key={href}>
                          <Link
                            href={href}
                            className={activeLink?.href === href ? "active" : ""}
                            aria-current={activeLink?.href === href ? "page" : undefined}
                            onClick={() => setMenu(false)}
                          >
                            <Icon size={18} aria-hidden="true" />
                            {label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </nav>
              <div className="nl-sidebar-bottom">
                <Link
                  href="/new/settings"
                  aria-current={
                    pathname.startsWith("/new/settings") ? "page" : undefined
                  }
                  onClick={() => setMenu(false)}
                >
                  <Settings size={17} />
                  Settings
                </Link>
                <Link href="/new?tour=show" onClick={() => setMenu(false)}>
                  <Compass size={17} />
                  Take the tour
                </Link>
                <Link href={helpFrom(pathname)} aria-current={pathname.startsWith("/new/help") ? "page" : undefined} onClick={() => setMenu(false)}>
                  <CircleHelp size={17} />
                  Help & guides
                </Link>
                <button
                  onClick={() => {
                    setFeedback(true);
                    setMenu(false);
                  }}
                >
                  <MessageSquare size={17} />
                  Give feedback
                </button>
                <UserMenu />
              </div>
            </aside>
            <div className="nl-workspace" inert={mobile && menu}>
              <NotificationProvider>
                <header className="nl-topbar">
                  <button
                    ref={menuRef}
                    className="nl-menu-toggle"
                    aria-label="Open navigation"
                    aria-controls="new-look-navigation"
                    aria-expanded={menu}
                    onClick={() => setMenu(true)}
                  >
                    <Menu size={21} />
                  </button>
                  <BudgetSwitcher compact="phone" />
                  <span className="nl-breadcrumb">
                    <b className="nl-breadcrumb-budget">{current?.accountName ?? "Your budget"}</b> <span>/</span>{" "}
                    {pageName}
                    {pathname.endsWith("/manage") ? " / Setup" : ""}
                  </span>
                  <div className="nl-top-actions">
                    <QuickSearch onFeedback={() => setFeedback(true)} />
                    <span className="nl-beta">New look · Beta</span>
                    <InterfaceSwitch target="classic" />
                    <NotificationBell />
                    <ThemeToggle />
                  </div>
                </header>
                <main className="nl-main" id="new-look-main">
                  <SubscriptionBanner />
                  <BudgetFreshness />
                  <MoneyRecovery />
                  <BudgetScope>{children}{assistantEnabled && <FloatingAssistant />}</BudgetScope>
                </main>
              </NotificationProvider>
            </div>
            <FeedbackDialog open={feedback} onOpenChange={setFeedback} />
            <Tour />
            <MoveNotice />
          </div>
        </BudgetProvider>
      </SidebarProvider>
    </SubscriptionProvider>
  );
}
