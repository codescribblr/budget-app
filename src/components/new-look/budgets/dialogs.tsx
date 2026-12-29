"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { budgetsChanged, type BudgetEntry } from "@/lib/budget-accounts-cache";
import { BudgetRequestError } from "@/lib/budget-request";
import { deleteLogin } from "@/lib/delete-login";
import { openBudget } from "@/lib/open-budget";
import { TAB_BUDGET_HEADER, setTabBudget } from "@/lib/tab-budget";
import { SkeletonLine } from "../home-skeleton";
import { NativeSelect } from "../native-select";
import { SetupDialog } from "../setup-dialog";
import { ColorField, NameField } from "./fields";

/** Changes a budget from any tab. It names that budget itself, because the tab may have another one open. */
async function changeBudget<T>({ accountId, revision }: BudgetEntry, method: "PUT" | "DELETE" | "GET", path = "", body: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(`/api/budget-accounts/${accountId}${path}`, {
    method,
    headers: { "Content-Type": "application/json", [TAB_BUDGET_HEADER]: String(accountId) },
    ...(method !== "GET" && { body: JSON.stringify({ ...body, expectedRevision: revision, expectedBudgetId: accountId }) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new BudgetRequestError(data?.error || "That didn’t work. Please try again.", response.status, data?.code);
  return data;
}

export function EditBudgetDialog({ budget, onClose }: { budget: BudgetEntry; onClose: () => void }) {
  const [name, setName] = useState(budget.accountName);
  const [color, setColor] = useState(budget.color);
  async function save() {
    try {
      await changeBudget(budget, "PUT", "", { name, color });
      budgetsChanged();
    } catch (error) {
      if (!(error instanceof BudgetRequestError) || error.code !== "STALE_RECORD") throw error;
      // The list loads again, so pressing Save once more keeps what's typed here.
      budgetsChanged();
      throw new Error("This budget was changed somewhere else a moment ago. Save again to use what’s here.");
    }
  }
  return (
    <SetupDialog title="Name and color" description="Everyone who shares this budget sees them." dirty={name.trim() !== budget.accountName || color !== budget.color} canEdit saveLabel="Save" saveDisabled={!name.trim()} onSave={save} onClose={onClose}>
      <NameField value={name} onChange={setName} />
      <ColorField value={color} onChange={setColor} />
    </SetupDialog>
  );
}

/** For the budget this tab has open. The tab moves on first, so nothing here asks for a budget that has just gone. */
async function goodbye<T>(budget: BudgetEntry, isCurrent: boolean, next: number | undefined, end: () => Promise<T>): Promise<T> {
  if (isCurrent) setTabBudget(next ?? null);
  try { return await end(); }
  catch (error) { if (isCurrent) setTabBudget(budget.accountId); throw error; }
}

interface Inside { accounts: number; envelopes: number; transactions: number; people: number }
const count = (many: number, one: string, more = `${one}s`) => `${many.toLocaleString()} ${many === 1 ? one : more}`;

export function DeleteBudgetDialog({ budget, budgets, defaultId, isCurrent, onClose }: { budget: BudgetEntry; budgets: BudgetEntry[]; defaultId: number | null; isCurrent: boolean; onClose: () => void }) {
  const others = budgets.filter(({ accountId }) => accountId !== budget.accountId);
  const isOnly = !others.length, wasDefault = budget.accountId === defaultId;
  const [typed, setTyped] = useState("");
  const [next, setNext] = useState(() => (others.find(({ isOwner }) => isOwner) ?? others[0])?.accountId);
  const [inside, setInside] = useState<Inside | "failed" | null>(null);
  const budgetGone = useRef(false);
  useEffect(() => {
    let active = true;
    changeBudget<Inside>(budget, "GET").then((held) => { if (active) setInside(held); }, () => { if (active) setInside("failed"); });
    return () => { active = false; };
    // Counted once, when the window opens.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove() {
    if (!budgetGone.current) {
      if (wasDefault && next) {
        const response = await fetch("/api/budget-accounts/default", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId: next }) });
        if (!response.ok) throw new Error("We couldn’t change which budget opens first, so nothing was deleted. Please try again.");
      }
      await goodbye(budget, isCurrent, next, () => changeBudget(budget, "DELETE"));
      budgetGone.current = true;
    }
    if (isOnly) {
      try { await deleteLogin(); }
      catch (error) { throw new Error(`Your budget was deleted, but your login wasn’t. ${(error as Error).message}`); }
      window.location.assign("/login");
      return new Promise<void>(() => {});
    }
    if (isCurrent && next) await openBudget(next, "/new/settings/account");
    budgetsChanged();
    toast.success(`${budget.accountName} was deleted`, { description: "You can bring it back for 30 days." });
  }

  return (
    <SetupDialog
      title={isOnly ? "Delete your budget and login?" : `Delete ${budget.accountName}?`}
      description={isOnly ? "This is your only budget, so your login is deleted with it. This can’t be undone." : "You can bring it back for 30 days."}
      dirty={!!typed} canEdit destructive
      saveLabel={isOnly ? "Delete budget and login" : "Delete budget"}
      saveDisabled={typed.trim().toLowerCase() !== budget.accountName.trim().toLowerCase()}
      onSave={remove} onClose={onClose}
    >
      <div className="nl-setup-callout">
        {inside === "failed" ? <p>Everything in this budget goes with it: accounts, envelopes and transactions.</p>
          : inside ? <p>{inside.accounts + inside.envelopes + inside.transactions ? `This budget holds ${count(inside.accounts, "account")}, ${count(inside.envelopes, "envelope")} and ${count(inside.transactions, "transaction")}.` : "Nothing has been added to this budget yet."}{inside.people > 0 && ` ${count(inside.people, "other person", "other people")} will lose access.`}</p>
          : <p role="status" aria-label="Counting what’s in this budget"><SkeletonLine width="80%" height={14} /></p>}
        <p>Its bank connections, API keys, AI apps, imports and alerts stop right away.{!isOnly && " If you bring it back, you’ll need to set those up again."}</p>
      </div>
      {wasDefault && others.length > 1 && (
        <label>
          Open this one first from now on
          <NativeSelect value={next} onChange={(event) => setNext(Number(event.target.value))}>
            {others.map(({ accountId, accountName }) => <option key={accountId} value={accountId}>{accountName}</option>)}
          </NativeSelect>
        </label>
      )}
      <label>
        Type “{budget.accountName}” to confirm
        <input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
      </label>
    </SetupDialog>
  );
}

export function LeaveBudgetDialog({ budget, budgets, isCurrent, onClose }: { budget: BudgetEntry; budgets: BudgetEntry[]; isCurrent: boolean; onClose: () => void }) {
  const next = budgets.find(({ accountId }) => accountId !== budget.accountId)?.accountId;
  async function leave() {
    const { nextAccountId } = await goodbye(budget, isCurrent, next, () => changeBudget<{ nextAccountId: number }>(budget, "DELETE", "/leave"));
    if (isCurrent) await openBudget(nextAccountId, "/new");
    budgetsChanged();
    toast.success(`You left ${budget.accountName}`);
  }
  return (
    <SetupDialog title={`Leave ${budget.accountName}?`} description="You won’t see it anymore. Its owner can invite you again." dirty={false} canEdit destructive allowUnchanged saveLabel="Leave budget" onSave={leave} onClose={onClose}>
      {!next ? <p className="nl-setup-callout">This is your only budget, so we’ll start an empty one for you.</p> : <p>Your other budgets don’t change.</p>}
    </SetupDialog>
  );
}
