"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MoreHorizontal, Plus } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useBudgets } from "@/hooks/use-budgets";
import { budgetsChanged, type BudgetEntry, type DeletedEntry } from "@/lib/budget-accounts-cache";
import { budgetRequest } from "@/lib/budget-request";
import { openBudget } from "@/lib/open-budget";
import { SkeletonLine } from "../home-skeleton";
import { CreateBudgetDialog } from "./create-dialog";
import { DeleteBudgetDialog, EditBudgetDialog, LeaveBudgetDialog } from "./dialogs";
import { day, lastDay } from "./dates";
import { Moves } from "./move/past-moves";
import { BudgetSwatch } from "./swatch";
import { WhatCounts, type Counting } from "./what-counts";

interface Extra { limit: number; deleted: DeletedEntry[]; counting: Counting }
type Task = { kind: "edit" | "delete" | "leave"; budget: BudgetEntry } | { kind: "create" };

export function ManageBudgets() {
  const { budgets, current, defaultId, loaded, failed, load } = useBudgets();
  const [extra, setExtra] = useState<Extra | null>(null);
  const [extraFailed, setExtraFailed] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const working = useRef(false);

  const loadExtra = useCallback(() => {
    budgetRequest<Extra>("/api/budget-accounts/manage").then((next) => { setExtra(next); setExtraFailed(false); }, () => setExtraFailed(true));
  }, []);
  useEffect(() => {
    loadExtra();
    window.addEventListener("accountRenamed", loadExtra);
    return () => window.removeEventListener("accountRenamed", loadExtra);
  }, [loadExtra]);

  /** One thing at a time. A second press waits for the first. */
  async function run(key: string, work: () => Promise<unknown>) {
    if (working.current) return;
    working.current = true;
    setBusy(key);
    try { await work(); }
    catch (error) { toast.error((error as Error).message); }
    finally { working.current = false; setBusy(null); }
  }
  const makeDefault = (budget: BudgetEntry) => run(`default-${budget.accountId}`, async () => {
    await budgetRequest("/api/budget-accounts/default", { accountId: budget.accountId }, "PUT");
    budgetsChanged();
    toast.success(`${budget.accountName} opens first now`);
  });
  const bringBack = (id: number) => run(`restore-${id}`, async () => {
    const { account } = await budgetRequest<{ account: { name: string } }>(`/api/budget-accounts/${id}/restore`, {});
    budgetsChanged();
    toast.success(`${account.name} is back`, { description: "Connect its banks, email imports and API keys again, and invite the people you shared it with." });
    // With none open, nothing else in the app has loaded yet.
    if (!budgets.length) await openBudget({ accountId: id, accountName: account.name }, "/new");
  });
  const copyReference = (budget: BudgetEntry) => navigator.clipboard.writeText(budget.accountPublicId)
    .then(() => toast.success("Budget reference copied"), () => toast.error("Couldn’t copy the budget reference"));

  if (failed && !loaded)
    return (
      <div className="nl-panel" role="alert">
        <h2>We couldn’t load your budgets</h2>
        <p>Nothing changed. Check your connection and try again.</p>
        <button type="button" className="nl-primary" onClick={load}>Try again</button>
      </div>
    );

  const close = () => setTask(null);
  /** The list loads again while a window is open, and saving needs what's in it now. */
  const latest = (budget: BudgetEntry) => budgets.find(({ accountId }) => accountId === budget.accountId) ?? budget;
  return (
    <div className="nl-budgets">
      <div className="nl-section-title">
        <h2>Your budgets</h2>
        <button type="button" className="nl-primary" disabled={!loaded} onClick={() => setTask({ kind: "create" })}><Plus size={16} aria-hidden="true" /> New budget</button>
      </div>
      {loaded && !budgets.length ? <p className="nl-notice">You don’t have a budget right now. Make a new one{extra?.deleted.length ? ", or bring one back below" : ""}.</p> : <ul className="nl-list nl-budget-list">
        {loaded ? budgets.map((budget) => {
          const isCurrent = budget === current, isDefault = budget.accountId === defaultId;
          return (
            <li key={budget.accountId}>
              <BudgetSwatch name={budget.accountName} color={budget.color} />
              <div>
                <h3>{budget.accountName}</h3>
                <p>{[isCurrent && "Open now", isDefault && budgets.length > 1 && "Opens first when you sign in", !budget.isOwner && (budget.role === "editor" ? "Shared with you. You can edit" : "Shared with you. You can view")].filter(Boolean).join(" · ") || "Yours"}</p>
              </div>
              {!isCurrent && (
                <button type="button" className="nl-secondary" disabled={!!busy} aria-busy={busy === `open-${budget.accountId}`} onClick={() => void run(`open-${budget.accountId}`, () => openBudget(budget, "/new"))}>
                  {busy === `open-${budget.accountId}` ? "Opening…" : "Open"}
                </button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger className="nl-icon-button" aria-label={`More for ${budget.accountName}`}><MoreHorizontal size={18} aria-hidden="true" /></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {budget.isOwner && <DropdownMenuItem onSelect={() => setTask({ kind: "edit", budget })}>Change name or color</DropdownMenuItem>}
                  {!isDefault && <DropdownMenuItem disabled={!!busy} onSelect={() => void makeDefault(budget)}>Open this one first</DropdownMenuItem>}
                  <DropdownMenuItem onSelect={() => void copyReference(budget)}>Copy reference for support</DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onSelect={() => setTask({ kind: budget.isOwner ? "delete" : "leave", budget })}>{budget.isOwner ? "Delete" : "Leave"}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        }) : [0, 1].map((row) => (
          <li key={row} role={row ? undefined : "status"} aria-label={row ? undefined : "Loading your budgets"} aria-hidden={row ? true : undefined}>
            <SkeletonLine width={32} height={32} />
            <div><SkeletonLine width={130} height={14} /><SkeletonLine width={190} height={11} /></div>
          </li>
        ))}
      </ul>}
      <p className="nl-setup-help">
        Each budget keeps its own accounts, envelopes and transactions.{" "}
        {extra && (extra.limit > 1 ? `Your plan covers up to ${extra.limit} budgets of your own.` : "Premium covers up to 5 budgets of your own.")}{" "}
        <Link href="/help/budgets/second-budget">Do I need a second budget?</Link>
      </p>

      {loaded && <Moves canMove={budgets.filter(({ isOwner }) => isOwner).length > 1} />}
      {budgets.length > 1 && <WhatCounts budgets={budgets} counting={extra?.counting ?? null} />}
      {extraFailed && !extra && <p className="nl-notice" role="alert">We couldn’t check for deleted budgets, or what counts in your net worth. <button type="button" className="nl-secondary" onClick={loadExtra}>Try again</button></p>}
      {!!extra?.deleted.length && (
        <>
          <div className="nl-section-title"><h2>Recently deleted</h2></div>
          <ul className="nl-list nl-budget-list">
            {extra.deleted.map(({ id, name, color, deletedAt }) => (
              <li key={id}>
                <BudgetSwatch name={name} color={color} />
                <div><h3>{name}</h3><p>Deleted {day(new Date(deletedAt))}. You can bring it back until {day(lastDay(deletedAt))}.</p></div>
                <button type="button" className="nl-secondary" disabled={!!busy} aria-busy={busy === `restore-${id}`} onClick={() => void bringBack(id)}>{busy === `restore-${id}` ? "Bringing back…" : "Bring back"}</button>
              </li>
            ))}
          </ul>
        </>
      )}

      {task?.kind === "create" && <CreateBudgetDialog budgets={budgets} limit={extra?.limit ?? null} current={current} onClose={close} />}
      {task?.kind === "edit" && <EditBudgetDialog budget={latest(task.budget)} onClose={close} />}
      {task?.kind === "delete" && <DeleteBudgetDialog budget={latest(task.budget)} budgets={budgets} deleted={extra?.deleted ?? null} defaultId={defaultId} isCurrent={task.budget.accountId === current?.accountId} onClose={close} />}
      {task?.kind === "leave" && <LeaveBudgetDialog budget={latest(task.budget)} budgets={budgets} isCurrent={task.budget.accountId === current?.accountId} onClose={close} />}
    </div>
  );
}
