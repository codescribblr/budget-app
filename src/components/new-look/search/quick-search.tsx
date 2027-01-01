"use client";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as KeyPress } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  CreditCard,
  Landmark,
  LogOut,
  Mail,
  MessageSquare,
  Monitor,
  Moon,
  ReceiptText,
  Repeat,
  RotateCw,
  Search,
  Shield,
  Sparkles,
  Sun,
  Tag as TagIcon,
  Target,
  WalletCards,
  X,
} from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useFeatures } from "@/contexts/FeatureContext";
import { useBudgets } from "@/hooks/use-budgets";
import { getCreditCardBalanceOwed } from "@/lib/credit-card-balance";
import { hasUnsavedChanges } from "@/lib/deployment/unsaved-changes";
import { money } from "@/lib/new-look";
import { openBudget } from "@/lib/open-budget";
import { signOut } from "@/lib/sign-out";
import { accountIcons } from "../account-type-icon";
import { useBudget } from "../budget-context";
import { SkeletonLine } from "../home-skeleton";
import { rememberInterface, useSwitchDestination } from "../interface-switch";
import { hasTool, navigation } from "../navigation";
import { SkeletonRegion } from "../skeleton-sections";
import { actionEntry, classicEntry, classicPages, helpEntries, morePages, pageEntry, quickActions, searchGroups, settingEntries, tourAction, type SearchEntry } from "./catalog";
import { findEntries } from "./match";
import { TRANSACTION_LETTERS, useSearchLists, useTransactionSearch, type SearchLists } from "./use-records";

/** Another window that has to be finished or closed first. */
const otherWindow = '[role="dialog"][data-state="open"]:not([data-slot="popover-content"]),[role="alertdialog"][data-state="open"],dialog[open]';
const never = () => () => {};
const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform);
const useMac = () => useSyncExternalStore(never, onMac, () => true);
const canLeave = () => !hasUnsavedChanges() || window.confirm("Leave this page and discard your unsaved edits?");

/** Finds any page, setting or record in this budget. Opens from the top bar, or with ⌘K. */
export function QuickSearch({ onFeedback }: { onFeedback: () => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const lists = useSearchLists(open, !!query.trim());
  const mac = useMac();
  // It starts empty every time.
  useEffect(() => { if (open) setQuery(""); }, [open]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      // Control-K deletes to the end of the line on a Mac, so it's left alone there.
      if (event.key.toLowerCase() !== "k" || !(onMac() ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey || event.defaultPrevented) return;
      if (document.querySelector(".nl-search-dialog[data-state=open]")) setOpen(false);
      else if (document.querySelector(otherWindow)) return;
      else setOpen(true);
      event.preventDefault();
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);
  return (
    <>
      <button type="button" className="nl-search-open" aria-label="Search" aria-haspopup="dialog" aria-keyshortcuts={mac ? "Meta+K" : "Control+K"} onClick={() => setOpen(true)}>
        <Search size={16} aria-hidden="true" />
        <span aria-hidden="true">Search</span>
        <kbd aria-hidden="true">{mac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="nl-search-dialog sm:max-w-[640px]" showCloseButton={false}>
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">Type to find a page, a setting, or anything in this budget. Use the arrow keys to choose, then press Enter.</DialogDescription>
          <SearchPanel query={query} setQuery={setQuery} lists={lists} close={() => setOpen(false)} onFeedback={onFeedback} />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** A line that can be chosen. Trying again leaves search open. */
type Row = Omit<SearchEntry, "group"> & { stay?: true };

interface PanelProps { query: string; setQuery: (query: string) => void; lists: SearchLists; close: () => void; onFeedback: () => void }
function SearchPanel({ query, setQuery, lists, close, onFeedback }: PanelProps) {
  const typed = query.trim();
  const router = useRouter();
  const { budgets, current } = useBudgets();
  const { entries, firstActions, menu, pending, failed, retry } = useEntries(lists, onFeedback);
  const transactions = useTransactionSearch(query);
  const groups = useMemo(() => findEntries(entries, typed), [entries, typed]);
  const base = useId();
  const list = useRef<HTMLDivElement>(null);
  // The best result is ready for Enter until another one is picked.
  const [picked, setPicked] = useState<string | null>(null);
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0; }, [typed]);

  const found = transactions.result;
  const looking = !!typed && (pending || transactions.pending);
  const allFound: Row[] = found?.total ? [
    ...found.transactions.slice(0, 5).map(({ id, date, description, merchant_name, total_amount, transaction_type }): Row => ({
      id: `transaction:${id}`, icon: ReceiptText, label: merchant_name || description,
      detail: `${shortDay(date)} · ${transaction_type === "income" ? "+" : ""}${money(total_amount)}`,
      href: `/new/transactions?${new URLSearchParams({ q: typed, transaction: String(id) })}`,
    })),
    { id: "transactions:all", icon: Search, label: found.total === 1 ? "See it in Transactions" : `See all ${found.total.toLocaleString("en-US")} in Transactions`, href: `/new/transactions?${new URLSearchParams({ q: typed })}` },
  ] : [];
  const again: Row[] = !!typed && (failed || transactions.failed) ? [{
    id: "retry", icon: RotateCw, label: "Some of your budget couldn’t be searched. Try again", stay: true,
    run: () => { if (failed) retry(); if (transactions.failed) transactions.retry(); },
  }] : [];
  const sections: { heading?: string; rows: Row[] }[] = [
    ...(typed ? groups.map(({ group, entries }) => ({ heading: searchGroups[group], rows: entries })) : [
      { heading: searchGroups.action, rows: firstActions }, { heading: searchGroups.page, rows: menu },
    ]),
    { heading: "Transactions", rows: allFound }, { rows: again },
  ].filter(({ rows }) => rows.length);
  const rows = sections.flatMap((section) => section.rows);
  const at = Math.max(0, rows.findIndex(({ id }) => id === picked));
  const nothing = !!typed && !rows.length && !looking;

  function choose({ href, run, stay }: Row) {
    if (!stay) close();
    if (run) return run();
    // Reviewing another envelope or opening the form keeps the current draft mounted.
    if (href && window.location.pathname === "/new/budget" && href.split("?")[0] === "/new/budget") {
      window.history.replaceState(null, "", href);
      return;
    }
    if (href && canLeave()) router.push(href);
  }
  function press(event: KeyPress) {
    if (event.nativeEvent.isComposing || !rows.length) return;
    if (event.key === "Enter") choose(rows[at]);
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const next = (at + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
      setPicked(rows[next].id);
      if (next) document.getElementById(`${base}-${next}`)?.scrollIntoView({ block: "nearest" });
      else if (list.current) list.current.scrollTop = 0;
    } else return;
    event.preventDefault();
  }
  let index = -1;
  return (
    <div className="nl-search">
      <div className="nl-search-box">
        <Search size={18} aria-hidden="true" />
        <input
          role="combobox" aria-label="Search" aria-expanded="true" aria-autocomplete="list" aria-controls={`${base}-list`} aria-activedescendant={rows.length ? `${base}-${at}` : undefined}
          value={query} onChange={(event) => { setQuery(event.target.value); setPicked(null); }} onKeyDown={press}
          maxLength={100} placeholder="Find a page, envelope, or store" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="go"
        />
        <button type="button" aria-label="Close search" onClick={close}><X size={18} aria-hidden="true" /></button>
      </div>
      <p className="sr-only" role="status">{!typed ? "" : looking ? "Searching" : nothing ? "Nothing found" : `${rows.length - again.length - (allFound.length ? 1 : 0)} found`}</p>
      {/* A click leaves the typing where it is. A swipe puts a phone's keyboard away, so it can't cover the last results. */}
      <div ref={list} className="nl-search-list" onMouseDown={(event) => event.preventDefault()} onTouchMove={() => (document.activeElement as HTMLElement | null)?.blur()}>
        <div id={`${base}-list`} role="listbox" aria-label="Results" aria-busy={looking}>
          {sections.map(({ heading, rows }) => (
            <div key={heading ?? "again"} role="group" aria-label={heading}>
              {heading && <p className="nl-search-heading" aria-hidden="true">{heading}</p>}
              {rows.map((row) => {
                const { id, label, detail, icon: Icon } = row, place = ++index;
                return (
                  <div key={id} id={`${base}-${place}`} role="option" aria-selected={place === at} className="nl-search-row" onClick={() => choose(row)}
                    onPointerMove={({ pointerType, movementX, movementY }) => { if (pointerType === "mouse" && (movementX || movementY)) setPicked(id); }}>
                    <Icon size={17} aria-hidden="true" />
                    <span className="nl-search-name">{label}</span>
                    {detail && <span className="nl-search-detail">{detail}</span>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {pending && !!typed && <Waiting label="Looking through the rest of your budget" rows={1} />}
        {transactions.pending && <Waiting label="Searching transactions" heading="Transactions" rows={3} />}
        {nothing && (
          <div className="nl-search-nothing">
            <strong>Nothing matches “{typed}”</strong>
            <p>{typed.length < TRANSACTION_LETTERS ? "Keep typing to search your transactions too." : "Try fewer words, or part of a store’s name."}</p>
          </div>
        )}
      </div>
      <footer className="nl-search-foot">
        <span>{budgets.length > 1 && current ? <>Searching <b>{current.accountName}</b></> : "Searches everything in your budget"}</span>
        <span className="nl-search-keys" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> move <kbd>↵</kbd> open <kbd>esc</kbd> close</span>
      </footer>
    </div>
  );
}

const shortDay = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function Waiting({ label, heading, rows }: { label: string; heading?: string; rows: number }) {
  return (
    <SkeletonRegion label={label} className="nl-search-waiting">
      {heading && <p className="nl-search-heading">{heading}</p>}
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="nl-search-row nl-search-blank">
          <SkeletonLine width={17} height={17} />
          <span className="nl-search-name"><SkeletonLine width={`${50 - i * 8}%`} /></span>
          <SkeletonLine width={64} />
        </div>
      ))}
    </SkeletonRegion>
  );
}

/** Everything that can be found by name. Transactions are looked up on the server instead. */
function useEntries({ goals, loans, assets, tags, charges }: SearchLists, onFeedback: () => void) {
  const router = useRouter(), classicDestination = useSwitchDestination("classic");
  const tools = useFeatures();
  const { data, error, canEdit, refresh } = useBudget();
  const { budgets, current, isAdmin } = useBudgets();
  const { theme, setTheme } = useTheme();
  const lists = [goals, loans, assets, tags, charges];

  const places = useMemo(() => {
    const here = ({ needs }: { needs?: Parameters<typeof hasTool>[0] }) => hasTool(needs, tools);
    const menu = navigation.filter(here).map(pageEntry);
    const actions = canEdit ? quickActions.filter(here) : [];
    return {
      menu,
      firstActions: actions.filter(({ first }) => first).map(actionEntry),
      all: [
        ...actions.map(actionEntry), actionEntry(tourAction),
        ...menu, ...morePages.filter(here).map(pageEntry), ...classicPages.filter(here).map(classicEntry),
        ...settingEntries, ...helpEntries,
      ],
    };
  }, [tools, canEdit]);

  const records = useMemo((): SearchEntry[] => [
    ...(data?.categories ?? []).filter((row) => !row.is_system && !row.is_buffer).map((row): SearchEntry => ({ id: `envelope:${row.id}`, group: "envelope", label: row.name, icon: Mail, detail: row.current_balance < 0 ? `${money(-row.current_balance)} over` : `${money(row.current_balance)} available`, href: `/new/budget?review=${row.id}` })),
    ...(data?.accounts ?? []).map((row): SearchEntry => ({ id: `account:${row.id}`, group: "account", label: row.name, icon: accountIcons[row.account_type] ?? Landmark, detail: money(row.balance), href: `/new/accounts/${row.id}` })),
    ...(data?.cards ?? []).map((row): SearchEntry => ({ id: `card:${row.id}`, group: "account", label: row.name, icon: CreditCard, detail: `${money(getCreditCardBalanceOwed(row))} owed`, href: `/new/credit-cards/${row.id}` })),
    ...(loans.rows ?? []).map((row): SearchEntry => ({ id: `loan:${row.id}`, group: "account", label: row.name, keywords: row.institution ?? "", icon: accountIcons.loan, detail: `${money(row.balance)} owed`, href: `/new/loans/${row.id}` })),
    ...(assets.rows ?? []).map((row): SearchEntry => ({ id: `asset:${row.id}`, group: "account", label: row.name, keywords: row.address ?? "", icon: accountIcons[row.asset_type] ?? accountIcons.other, detail: money(row.current_value), href: `/new/investments/${row.id}` })),
    ...(goals.rows ?? []).map((row): SearchEntry => ({ id: `goal:${row.id}`, group: "goal", label: row.name, icon: Target, detail: `${Math.round(row.progress_percentage || 0)}% there`, href: `/new/goals?goal=${row.id}` })),
    ...(charges.rows ?? []).map((row): SearchEntry => ({ id: `subscription:${row.key}`, group: "subscription", label: row.name, icon: Repeat, detail: money(row.expectedCents / 100), href: `/new/subscriptions/${encodeURIComponent(row.key)}` })),
    ...(tags.rows ?? []).map((row): SearchEntry => ({ id: `tag:${row.id}`, group: "tag", label: row.name, icon: TagIcon, href: `/new/transactions?tags=${row.id}` })),
  ], [data, loans.rows, assets.rows, goals.rows, charges.rows, tags.rows]);

  const isOwner = current?.isOwner;
  const doing = useMemo((): SearchEntry[] => {
    const act = (id: string, label: string, icon: SearchEntry["icon"], keywords: string, run: () => void, more?: Partial<SearchEntry>): SearchEntry => ({ id: `do:${id}`, group: "action", label, icon, keywords, run, ...more });
    const using = (id: string) => (theme === id ? { detail: "On now" } : undefined);
    return [
      act("light", "Use light mode", Sun, "theme appearance bright color", () => setTheme("light"), using("light")),
      act("dark", "Use dark mode", Moon, "theme appearance night color", () => setTheme("dark"), using("dark")),
      act("system", "Match this device’s theme", Monitor, "system automatic appearance light dark mode color", () => setTheme("system"), using("system")),
      act("feedback", "Give feedback", MessageSquare, "suggestion problem idea bug report", onFeedback),
      act("classic", "Switch to classic", ArrowLeftRight, "old look interface version", () => {
        if (!canLeave()) return;
        rememberInterface("classic");
        router.push(classicDestination);
      }),
      act("sign-out", "Sign out", LogOut, "log out logout leave exit", () => {
        if (canLeave()) void signOut().then(() => { router.push("/login"); router.refresh(); }, () => toast.error("We couldn’t sign you out. Please try again."));
      }),
      ...(isAdmin ? [act("admin", "Admin", Shield, "users usage", () => { if (canLeave()) router.push("/admin"); }, { group: "page" })] : []),
      ...budgets.filter((budget) => budget !== current).map((budget) => act(`budget:${budget.accountId}`, budget.accountName, WalletCards, "switch open another budget", () => {
        void openBudget(budget).catch((error: Error) => toast.error(error.message));
      }, { group: "budget" })),
      // A tool that's off has no page yet. This is where it gets turned on, which only an owner can do.
      ...(isOwner ? tools.features.filter(({ key }) => !hasTool([key], tools)).map(({ key, name, description }): SearchEntry => ({ id: `tool:${key}`, group: "setting", label: `Turn on ${name}`, icon: Sparkles, keywords: description, detail: "Off", href: "/new/settings/features" })) : []),
    ];
  }, [theme, setTheme, onFeedback, router, classicDestination, isAdmin, budgets, current, isOwner, tools]);

  const entries = useMemo(() => [...places.all, ...doing, ...records], [places, doing, records]);
  return {
    entries, menu: places.menu, firstActions: places.firstActions,
    pending: (!data && !error) || lists.some((each) => each.pending),
    failed: (!data && !!error) || lists.some((each) => each.failed),
    retry: () => {
      if (!data) void refresh().catch(() => {});
      for (const each of lists) if (each.failed) each.retry();
    },
  };
}
