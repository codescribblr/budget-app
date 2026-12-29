"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { budgetsChanged, type BudgetEntry, type DeletedEntry } from "@/lib/budget-accounts-cache";
import { useSubscription } from "@/contexts/SubscriptionContext";
import { BudgetRequestError } from "@/lib/budget-request";
import { deleteLogin } from "@/lib/delete-login";
import { money } from "@/lib/new-look";
import { openBudget } from "@/lib/open-budget";
import { TAB_BUDGET_HEADER, setTabBudget } from "@/lib/tab-budget";
import { SkeletonLine } from "../home-skeleton";
import { NativeSelect } from "../native-select";
import { SetupDialog } from "../setup-dialog";
import { day, lastDay } from "./dates";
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

/** `netWorth` is what this budget adds to the total, or null when it isn't part of it. */
interface Inside { accounts: number; envelopes: number; transactions: number; people: number; netWorth: number | null }
const count = (many: number, one: string, more = `${one}s`) => `${many.toLocaleString()} ${many === 1 ? one : more}`;

/** `deleted` is null until it's known. Somebody's only budget takes their login, and those with it, so it waits for that. */
export function DeleteBudgetDialog({ budget, budgets, deleted, defaultId, isCurrent, onClose }: { budget: BudgetEntry; budgets: BudgetEntry[]; deleted: DeletedEntry[] | null; defaultId: number | null; isCurrent: boolean; onClose: () => void }) {
  const others = budgets.filter(({ accountId }) => accountId !== budget.accountId);
  const { hasPlan, loading: planLoading } = useSubscription();
  const isOnly = !others.length, wasDefault = budget.accountId === defaultId;
  // The name typed for "you can bring it back" never counts for "and your login, for good".
  const [entry, setEntry] = useState({ isOnly, text: "" });
  const typed = entry.isOnly === isOnly ? entry.text : "";
  const setTyped = (text: string) => setEntry({ isOnly, text });
  const [picked, setPicked] = useState<number | null>(null);
  const next = others.find(({ accountId }) => accountId === picked) ?? others.find(({ isOwner }) => isOwner) ?? others[0];
  const [inside, setInside] = useState<Inside | "failed" | null>(null);
  /** Set once the budget is gone, with what goes with the login. Only the login is left to try again. */
  const losing = useRef<number[] | null>(null);
  useEffect(() => {
    let active = true;
    changeBudget<Inside>(budget, "GET").then((held) => { if (active) setInside(held); }, () => { if (active) setInside("failed"); });
    return () => { active = false; };
    // Counted once, when the window opens.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove() {
    if (!losing.current) {
      const alsoGoing = isOnly ? deleted!.map(({ id }) => id) : [];
      try { await goodbye(budget, isCurrent, next?.accountId, () => changeBudget(budget, "DELETE", "", isOnly ? { deleteLogin: true, losing: alsoGoing } : {})); }
      catch (error) {
        if (!(error instanceof BudgetRequestError) || !["changed", "STALE_RECORD"].includes(error.code ?? "")) throw error;
        // This window is about to say something else, so what was typed was for the old words.
        budgetsChanged();
        setTyped("");
        throw new Error("Your budgets changed somewhere else, so nothing was deleted. Check what this says now, then type the name again.");
      }
      losing.current = [budget.accountId, ...alsoGoing];
    }
    if (isOnly) {
      try { await deleteLogin(losing.current); }
      catch (error) { throw new Error(`Your budget was deleted, but your login wasn’t. ${(error as Error).message}`); }
      window.location.assign("/login");
      return new Promise<void>(() => {});
    }
    // If this fails, the oldest one they own opens first, and it can be changed here.
    if (wasDefault && next) await fetch("/api/budget-accounts/default", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId: next.accountId }) }).catch(() => {});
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
      saveDisabled={typed.trim().toLowerCase() !== budget.accountName.trim().toLowerCase() || (isOnly && (!deleted || planLoading))}
      onSave={remove} onClose={onClose}
    >
      <div className="nl-setup-callout">
        {inside === "failed" ? <p>Everything in this budget goes with it: accounts, envelopes and transactions.</p>
          : inside ? <p>{inside.accounts + inside.envelopes + inside.transactions ? `This budget holds ${count(inside.accounts, "account")}, ${count(inside.envelopes, "envelope")} and ${count(inside.transactions, "transaction")}.` : "Nothing has been added to this budget yet."}{inside.people > 0 && ` ${count(inside.people, "other person", "other people")} will lose access.`}</p>
          : <p role="status" aria-label="Counting what’s in this budget"><SkeletonLine width="80%" height={14} /></p>}
        {inside && inside !== "failed" && !!inside.netWorth && <p>Your net worth will go {inside.netWorth > 0 ? "down" : "up"} by {money(Math.abs(inside.netWorth))}.</p>}
        <p>Its bank connections, API keys, AI apps, imports and alerts stop right away.{!isOnly && " If you bring it back, you’ll need to set those up again."}</p>
        {isOnly && hasPlan && <p><strong>Your Premium plan ends right away, with no refund.</strong></p>}
      </div>
      {isOnly && (deleted
        ? deleted.length > 0 && (
          <div className="nl-setup-callout" role="alert">
            <p>These go for good too. You could still bring them back today:</p>
            <ul>{deleted.map(({ id, name, deletedAt }) => <li key={id}><strong>{name}</strong>, until {day(lastDay(deletedAt))}</li>)}</ul>
            <p>To keep one, close this and bring it back first.</p>
          </div>
        )
        : <p className="nl-notice" role="status">We’re checking for deleted budgets that would go too. If this doesn’t go away, close this window and try again.</p>)}
      {wasDefault && others.length > 1 && (
        <label>
          Open this one first from now on
          <NativeSelect value={next?.accountId} onChange={(event) => setPicked(Number(event.target.value))}>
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
    if (isCurrent) await openBudget(budgets.find(({ accountId }) => accountId === nextAccountId) ?? { accountId: nextAccountId, accountName: "your new budget" }, "/new");
    budgetsChanged();
    toast.success(`You left ${budget.accountName}`);
  }
  return (
    <SetupDialog title={`Leave ${budget.accountName}?`} description="You won’t see it anymore. Its owner can invite you again." dirty={false} canEdit destructive allowUnchanged saveLabel="Leave budget" onSave={leave} onClose={onClose}>
      {!next ? <p className="nl-setup-callout">This is your only budget, so we’ll start an empty one for you.</p> : <p>Your other budgets don’t change.</p>}
    </SetupDialog>
  );
}
