"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Plus, Settings2, Shield } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useBudgets } from "@/hooks/use-budgets";
import { APP_SHORT_NAME } from "@/lib/branding";
import type { BudgetEntry } from "@/lib/budget-accounts-cache";
import { budgetRequest } from "@/lib/budget-request";
import { openBudget } from "@/lib/open-budget";
import { SkeletonLine } from "../home-skeleton";
import { CreateBudgetDialog } from "./create-dialog";
import { BudgetSwatch } from "./swatch";

const roles = { owner: "", editor: "You can edit", viewer: "You can view" };

/** Says which budget this tab is in, and opens another. `compact` is one line, for a top bar: only on phones, or always. */
export function BudgetSwitcher({ compact, onNavigate }: { compact?: "phone" | "always"; onNavigate?: () => void }) {
  const router = useRouter();
  const { budgets, current, failed, load, loaded, defaultId, isAdmin } = useBudgets();
  const [opening, setOpening] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [limit, setLimit] = useState<number | null>(null);
  const busy = useRef(false);

  async function open(budget: BudgetEntry) {
    if (busy.current || budget.accountId === current?.accountId) return;
    busy.current = true;
    setOpening(budget.accountId);
    try { await openBudget(budget.accountId); }
    catch (error) { toast.error((error as Error).message); }
    busy.current = false;
    setOpening(null);
  }
  function go(href: string) { onNavigate?.(); router.push(href); }
  /** Ready before anyone presses New budget. The server checks again when they do. */
  function opened(isOpen: boolean) {
    if (!isOpen) return;
    if (failed) load();
    void budgetRequest<{ limit: number }>("/api/budget-accounts/manage").then((next) => setLimit(next.limit), () => {});
  }

  const shown = budgets.find(({ accountId }) => accountId === opening) ?? current;
  const own = budgets.filter(({ isOwner }) => isOwner), shared = budgets.filter(({ isOwner }) => !isOwner);
  const item = (budget: BudgetEntry) => (
    <DropdownMenuItem key={budget.accountId} className="nl-budget-item" aria-current={budget === current || undefined} onSelect={() => void open(budget)}>
      <BudgetSwatch name={budget.accountName} color={budget.color} small />
      <span>
        <strong>{budget.accountName}</strong>
        {(budget.accountId === defaultId && budgets.length > 1 || !budget.isOwner) && <small>{budget.isOwner ? "Opens first" : roles[budget.role]}</small>}
      </span>
      {budget === current && <Check size={16} aria-label="Open now" />}
    </DropdownMenuItem>
  );

  return (
    <>
      <DropdownMenu onOpenChange={opened}>
        <DropdownMenuTrigger className="nl-budget-switcher" data-compact={compact} aria-label={shown ? `Budget: ${shown.accountName}. Switch budget` : "Switch budget"} aria-busy={opening !== null}>
          {shown ? <BudgetSwatch name={shown.accountName} color={shown.color} small={!!compact} /> : <SkeletonLine width={compact ? 24 : 32} height={compact ? 24 : 32} />}
          <span className="nl-budget-switcher-name">
            {shown ? <strong>{shown.accountName}</strong> : loaded || failed ? <strong>Choose a budget</strong> : <SkeletonLine width={90} height={14} />}
            {!compact && <small>{opening !== null ? "Opening…" : APP_SHORT_NAME}</small>}
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="nl-budget-menu" align="start" sideOffset={6}>
          {own.length > 0 && <DropdownMenuLabel>Your budgets</DropdownMenuLabel>}
          {own.map(item)}
          {shared.length > 0 && <DropdownMenuLabel>Shared with you</DropdownMenuLabel>}
          {shared.map(item)}
          {budgets.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem className="nl-budget-item" onSelect={() => setCreating(true)}><Plus size={16} /> New budget</DropdownMenuItem>
          <DropdownMenuItem className="nl-budget-item" onSelect={() => go("/new/settings/account")}><Settings2 size={16} /> Manage budgets</DropdownMenuItem>
          {isAdmin && <DropdownMenuItem className="nl-budget-item" onSelect={() => go("/admin")}><Shield size={16} /> Admin</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      {creating && <CreateBudgetDialog budgets={budgets} limit={limit} onClose={() => setCreating(false)} />}
    </>
  );
}
