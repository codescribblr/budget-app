"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Plus, Settings2, Shield, Wallet } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useBudgets } from "@/hooks/use-budgets";
import { APP_SHORT_NAME } from "@/lib/branding";
import type { BudgetEntry } from "@/lib/budget-accounts-cache";
import { budgetRequest } from "@/lib/budget-request";
import { hasUnsavedChanges } from "@/lib/deployment/unsaved-changes";
import { openBudget } from "@/lib/open-budget";
import { SkeletonLine } from "../home-skeleton";
import { CreateBudgetDialog } from "./create-dialog";
import { BudgetSwatch } from "./swatch";

const roles = { owner: "", editor: "You can edit", viewer: "You can view" };

interface SwitcherProps {
  compact?: "phone" | "always";
  onNavigate?: () => void;
  /** The server-gated Admin layout is its own destination, independent of this tab's budget. */
  admin?: boolean;
}

export function BudgetSwitcher({ compact, onNavigate, admin = false }: SwitcherProps) {
  const router = useRouter();
  const { budgets, current, failed, load, loaded, defaultId, isAdmin } = useBudgets();
  const [creating, setCreating] = useState(false);
  const [limit, setLimit] = useState<number | null>(null);
  const busy = useRef(false);

  async function open(budget: BudgetEntry) {
    if (busy.current) return;
    if (budget.accountId === current?.accountId) {
      // Returning from Admin doesn't need a budget switch or an import reset.
      if (admin) go("/new");
      return;
    }
    busy.current = true;
    try { await openBudget(budget); }
    catch (error) { toast.error((error as Error).message); }
    busy.current = false;
  }
  function go(href: string) {
    if (hasUnsavedChanges() && !window.confirm("Leave this page and discard your unsaved edits?")) return;
    onNavigate?.();
    router.push(href);
  }
  /** Ready before anyone presses New budget. The server checks again when they do. */
  function opened(isOpen: boolean) {
    if (!isOpen) return;
    void budgetRequest<{ limit: number }>("/api/budget-accounts/manage").then((next) => setLimit(next.limit), () => {});
  }

  const own = budgets.filter(({ isOwner }) => isOwner), shared = budgets.filter(({ isOwner }) => !isOwner);
  const selected = admin ? null : current;
  const label = admin ? "Admin" : current?.accountName ?? (loaded || failed ? "Choose a budget" : null);
  const size = compact ? 24 : 32;
  const item = (budget: BudgetEntry) => (
    <DropdownMenuItem key={budget.accountId} className="nl-budget-item" aria-current={budget === selected || undefined} onSelect={() => void open(budget)}>
      <BudgetSwatch name={budget.accountName} color={budget.color} small />
      <span>
        <strong>{budget.accountName}</strong>
        {(budget.accountId === defaultId && budgets.length > 1 || !budget.isOwner) && <small>{budget.isOwner ? "Opens first" : roles[budget.role]}</small>}
      </span>
      {budget === selected && <Check size={16} aria-label="Open now" />}
    </DropdownMenuItem>
  );

  return (
    <>
      <DropdownMenu onOpenChange={opened}>
        <DropdownMenuTrigger className="nl-budget-switcher" data-compact={compact}
          aria-label={admin ? "Admin. Switch budget" : current ? `Budget: ${current.accountName}. Switch budget` : "Switch budget"}>
          {admin ? <span className="nl-budget-swatch nl-budget-admin" data-small={!!compact} aria-hidden="true"><Shield size={compact ? 15 : 19} /></span>
            : current ? <BudgetSwatch name={current.accountName} color={current.color} small={!!compact} />
              : label ? <span className="nl-budget-swatch nl-budget-placeholder" data-small={!!compact} aria-hidden="true"><Wallet size={18} /></span>
                : <SkeletonLine width={size} height={size} />}
          <span className="nl-budget-switcher-name">
            {label ? <strong>{label}</strong> : <SkeletonLine width={90} height={14} />}
            {!compact && <small>{APP_SHORT_NAME}</small>}
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="nl-budget-menu" align="start" sideOffset={6}>
          {failed ? <DropdownMenuItem className="nl-budget-item" onSelect={event => { event.preventDefault(); load(); }}>
            Couldn’t load budgets. Try again
          </DropdownMenuItem> : !loaded && <div className="nl-budget-item flex items-center" role="status" aria-label="Loading budgets">
            <SkeletonLine width={24} height={24} /><SkeletonLine width={120} />
          </div>}
          {own.length > 0 && <DropdownMenuLabel>Your budgets</DropdownMenuLabel>}
          {own.map(item)}
          {shared.length > 0 && <DropdownMenuLabel>Shared with you</DropdownMenuLabel>}
          {shared.map(item)}
          {budgets.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem className="nl-budget-item" disabled={!loaded} onSelect={() => setCreating(true)}><Plus size={16} /> New budget</DropdownMenuItem>
          <DropdownMenuItem className="nl-budget-item" onSelect={() => go("/new/settings/account")}><Settings2 size={16} /> Manage budgets</DropdownMenuItem>
          {(admin || isAdmin) && <DropdownMenuItem className="nl-budget-item" aria-current={admin || undefined} onSelect={() => go("/admin")}>
            <Shield size={16} /><span>Admin</span>{admin && <Check size={16} aria-label="Open now" />}
          </DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      {creating && <CreateBudgetDialog budgets={budgets} limit={limit} current={current} onClose={() => setCreating(false)} />}
    </>
  );
}
