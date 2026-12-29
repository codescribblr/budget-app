"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home,
  Wallet,
  Landmark,
  ReceiptText,
  Repeat,
  ChartNoAxesCombined,
  CalendarDays,
  Target,
  ArrowDownToLine,
  Menu,
  X,
  MessageSquare,
  CircleHelp,
  Compass,
  Mail,
  Banknote,
  Settings,
  Sparkles,
} from "lucide-react";
import { SidebarProvider } from "@/components/ui/sidebar";
import { SubscriptionProvider } from "@/contexts/SubscriptionContext";
import { useFeatures } from "@/contexts/FeatureContext";
import { SubscriptionBanner } from "@/components/subscription/SubscriptionBanner";
import { useBudgets } from "@/hooks/use-budgets";
import { UserMenu } from "@/components/layout/user-menu";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { NotificationCenter } from "@/components/notifications/NotificationCenter";
import { InterfaceSwitch } from "./interface-switch";
import { MoneyRecovery } from "./money-recovery";
import { BudgetFreshness } from "./budget-freshness";
import { UNAVAILABLE } from "@/lib/tab-budget";
import { MoveNotice } from "./budgets/move/running";
import { BudgetSwitcher } from "./budgets/switcher";
import { BudgetProvider, BudgetScope } from "./budget-context";
import { FeedbackDialog } from "./feedback-dialog";
import { FloatingAssistant } from "./assistant/workspace";
import { Tour } from "./tour/tour";
import "./new-look.css";
import "./assistant/assistant.css";
import "./planning.css";
import "./housekeeping.css";
import "./cash-accounts.css";
import "./subscriptions/subscriptions.css";

const navigation = [
  { href: "/new", label: "Home", icon: Home },
  { href: "/new/budget", label: "Envelopes", icon: Mail },
  { href: "/new/accounts", label: "Accounts", icon: Landmark },
  { href: "/new/imports", label: "Import & review", icon: ArrowDownToLine },
  { href: "/new/transactions", label: "Transactions", icon: ReceiptText },
  { href: "/new/subscriptions", label: "Subscriptions", icon: Repeat },
  { href: "/new/reports", label: "Reports", icon: ChartNoAxesCombined },
  { href: "/new/plan", label: "Monthly plan", icon: CalendarDays },
  { href: "/new/income", label: "Income", icon: Banknote },
  { href: "/new/payday", label: "Allocate paycheck", icon: Wallet },
];
export function NewLookLayout({ children }: { children: React.ReactNode }) {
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
  const { isFeatureEnabled, hasPremium } = useFeatures();
  const { current } = useBudgets();
  const hasPlanning =
    hasPremium &&
    (isFeatureEnabled("goals") || isFeatureEnabled("income_buffer"));
  const findsSubscriptions = hasPremium && isFeatureEnabled("recurring_transactions");
  const links = [
    ...navigation.filter(({ href }) => findsSubscriptions || href !== "/new/subscriptions"),
    ...(hasPlanning ? [{ href: "/new/goals", label: "Goals & buffer", icon: Target }] : []),
  ];
  const assistantEnabled = hasPremium && isFeatureEnabled("ai_chat");
  const visibleLinks = assistantEnabled ? [...links,{href:"/new/assistant",label:"Assistant",icon:Sparkles}] : links;
  const activeLink = visibleLinks.find(
    (link) =>
      (link.href === "/new/accounts" &&
        (pathname.startsWith("/new/loans") ||
          pathname.startsWith("/new/investments") ||
          pathname.startsWith("/new/credit-cards") ||
          pathname.startsWith("/new/pending-checks"))) ||
      pathname === link.href ||
      (link.href !== "/new" && pathname.startsWith(`${link.href}/`)),
  );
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
              <p className="nl-eyebrow nl-nav-label">Your budget</p>
              <nav>
                {visibleLinks.map(({ href, label, icon: Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    className={activeLink?.href === href ? "active" : ""}
                    aria-current={
                      activeLink?.href === href ? "page" : undefined
                    }
                    onClick={() => setMenu(false)}
                  >
                    <Icon size={18} />
                    {label}
                  </Link>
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
                <Link href="/help">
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
                  {pathname.startsWith("/new/settings")
                    ? "Settings"
                    : activeLink?.label || (pathname === UNAVAILABLE ? "Your budgets" : "New look")}
                  {pathname.endsWith("/manage") ? " / Setup" : ""}
                </span>
                <div className="nl-top-actions">
                  <span className="nl-beta">New look · Beta</span>
                  <InterfaceSwitch target="classic" />
                  <NotificationCenter />
                  <ThemeToggle />
                </div>
              </header>
              <main className="nl-main" id="new-look-main">
                <SubscriptionBanner />
                <BudgetFreshness />
                <MoneyRecovery />
                <BudgetScope>{children}{assistantEnabled && <FloatingAssistant />}</BudgetScope>
              </main>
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
