"use client";
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { unusedColor } from "@/lib/budget-colors";
import { budgetsChanged, type BudgetEntry } from "@/lib/budget-accounts-cache";
import { budgetRequest } from "@/lib/budget-request";
import { openBudget } from "@/lib/open-budget";
import { NativeSelect } from "../native-select";
import { SetupDialog } from "../setup-dialog";
import { ColorField, NameField } from "./fields";

/** The most budgets one person can own, with Premium. */
const MOST = 5;
const SETUP = "/new/setup", MOVE = "/new/settings/account/move";
const starts = [
  { page: SETUP, title: "Set it up with a few questions", note: "We’ll suggest envelopes from your answers." },
  { page: "/new", title: "Start empty", note: "Add your own accounts and envelopes." },
];
const moveIn = { page: MOVE, title: "Move accounts in", note: "Pick accounts and envelopes from a budget you have. Their history comes along." };

/** `limit` is null while it loads. The server checks it again either way. */
export function CreateBudgetDialog({ budgets, limit, current, onClose }: { budgets: BudgetEntry[]; limit: number | null; current: BudgetEntry | null; onClose: () => void }) {
  const own = budgets.filter(({ isOwner }) => isOwner);
  const [name, setName] = useState("");
  const [color, setColor] = useState(() => unusedColor(budgets));
  const [copyFrom, setCopyFrom] = useState("");
  const [page, setPage] = useState(starts[0].page);

  if (limit !== null && own.length >= limit) return <AtTheLimit limit={limit} onClose={onClose} />;

  async function create() {
    const { account } = await budgetRequest<{ account: { id: number; name: string } }>("/api/budget-accounts", { name, color, skipSetup: page !== SETUP, ...(copyFrom && { copyFrom: Number(copyFrom) }) });
    budgetsChanged();
    const ready = () => toast.success(`${account.name} is ready. Open it from the budget menu.`);
    // It exists now, so a problem opening it must not offer to create it again.
    const from = own.find((budget) => budget === current) ?? own[0];
    await openBudget({ accountId: account.id, accountName: account.name }, page === MOVE ? `${MOVE}?from=${from.accountId}&to=${account.id}` : page).then(ready, ready);
  }

  return (
    <SetupDialog title="New budget" description="It keeps its own accounts, envelopes and transactions, separate from your other budgets." dirty={!!name.trim()} canEdit saveLabel="Create budget" onSave={create} onClose={onClose}>
      <NameField value={name} onChange={setName} />
      <ColorField value={color} onChange={setColor} />
      {own.length > 0 && (
        <label>
          Copy settings from
          <NativeSelect value={copyFrom} onChange={(event) => setCopyFrom(event.target.value)} aria-describedby="budget-copy-help">
            <option value="">Nothing, start fresh</option>
            {own.map(({ accountId, accountName }) => <option key={accountId} value={accountId}>{accountName}</option>)}
          </NativeSelect>
          <small id="budget-copy-help" aria-hidden="true">Copies budget tools, merchant names, tags and CSV templates. Your accounts, envelopes and people stay where they are.</small>
        </label>
      )}
      <fieldset className="nl-purpose-picker">
        <legend>Then</legend>
        {(own.length ? [...starts, moveIn] : starts).map((start) => (
          <label key={start.page} className="nl-purpose-option" data-selected={page === start.page}>
            <input type="radio" name="budget-start" checked={page === start.page} onChange={() => setPage(start.page)} />
            <span><strong>{start.title}</strong><small>{start.note}</small></span>
          </label>
        ))}
      </fieldset>
    </SetupDialog>
  );
}

function AtTheLimit({ limit, onClose }: { limit: number; onClose: () => void }) {
  const most = limit >= MOST;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="new-look nl-dialog">
        <DialogHeader>
          <DialogTitle>{most ? `You have ${limit} budgets` : "Add budgets with Premium"}</DialogTitle>
          <DialogDescription>
            {most
              ? `${limit} is the most one person can own. Delete one you don’t need to make room.`
              : `The free plan covers one budget of your own. Premium covers up to ${MOST}, with one subscription for all of them.`}
          </DialogDescription>
        </DialogHeader>
        <div className="nl-form-actions">
          <button type="button" className="nl-secondary" onClick={onClose}>Close</button>
          {most
            ? <Link className="nl-primary" href="/new/settings/account" onClick={onClose}>Manage budgets</Link>
            : <Link className="nl-primary" href="/new/settings/subscription" onClick={onClose}>See Premium</Link>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
