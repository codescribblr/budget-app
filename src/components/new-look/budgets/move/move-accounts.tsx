"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { useBudgets } from "@/hooks/use-budgets";
import { pickKey, withSuggestions, type MoveKind, type MoveOptions } from "@/lib/account-moves";
import { budgetsChanged, type BudgetEntry } from "@/lib/budget-accounts-cache";
import { resourceRefresh } from "@/lib/resource-refresh";
import { useUnsavedChanges } from "../../budget-context";
import { PageHeading } from "../../common";
import { NativeSelect } from "../../native-select";
import { useBudgetResource } from "../../use-budget-resource";
import { CheckMove } from "./check";
import { ChooseWhatMoves } from "./choose";
import { ChooseSkeleton } from "./skeleton";
import "./move.css";

const page = "/new/settings/account/move";
export const BackToBudgets = () => <Link href="/new/settings/account" className="nl-settings-back"><ArrowLeft size={16} aria-hidden="true" /> Manage budgets</Link>;

export function MoveAccounts() {
  const { budgets, current, loaded, failed, load } = useBudgets();
  const params = useSearchParams();
  const own = budgets.filter(({ isOwner }) => isOwner);
  const named = (which: string) => own.find(({ accountId }) => String(accountId) === params.get(which));
  const from = named("from") ?? own.find((budget) => budget === current) ?? own[0];
  const others = own.filter((budget) => budget !== from), given = named("to");
  const to = given && given !== from ? given : others.length === 1 ? others[0] : null;
  // The address holds the choice, so a reload or a shared link keeps it.
  const go = (nextFrom: BudgetEntry, nextTo: BudgetEntry | null, step?: "check") => {
    const address = `${page}?${new URLSearchParams({ from: String(nextFrom.accountId), ...(nextTo && { to: String(nextTo.accountId) }), ...(step && { step }) })}`;
    if (step) window.history.pushState(null, "", address); else window.history.replaceState(null, "", address);
  };

  if (!loaded && failed) return (
    <>
      <BackToBudgets />
      <div className="nl-panel" role="alert">
        <h2>We couldn’t load your budgets</h2>
        <p>Nothing changed. Check your connection and try again.</p>
        <button type="button" className="nl-primary" onClick={load}>Try again</button>
      </div>
    </>
  );
  if (!loaded) return <><BackToBudgets /><ChooseHeading /><ChooseSkeleton /></>;
  if (own.length < 2) return (
    <>
      <BackToBudgets />
      <ChooseHeading />
      <div className="nl-panel">
        <h2>You need a second budget first</h2>
        <p>Accounts can only move between budgets you own, and you own {own.length ? "one" : "none"}. Make another one, then come back here.</p>
        <Link href="/new/settings/account" className="nl-primary">Go to your budgets</Link>
      </div>
    </>
  );
  return <Mover key={from.accountId} own={own} from={from} to={to} checking={params.get("step") === "check"} go={go} />;
}

const ChooseHeading = () => <PageHeading eyebrow="Settings · your login" title="Move accounts" description="Pick what belongs in another budget. It moves with its whole history, so nothing gets counted twice." />;

function Mover({ own, from, to, checking, go }: { own: BudgetEntry[]; from: BudgetEntry; to: BudgetEntry | null; checking: boolean; go: (from: BudgetEntry, to: BudgetEntry | null, step?: "check") => void }) {
  const router = useRouter();
  const { data: options, error, retry } = useBudgetResource<MoveOptions>(`/api/budget-accounts/move?from=${from.accountId}`, ["balances", "envelopes", "planning"]);
  /** What the person ticked or unticked. The rest follows from it. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const { picked, suggested } = useMemo(() => options ? withSuggestions(options, chosen) : { picked: new Set<string>(), suggested: new Set<string>() }, [options, chosen]);
  /** What's being checked. Nothing gets added to it unless the person says so there. */
  const [checked, setChecked] = useState<ReadonlySet<string> | null>(null);
  /** One id for this page, so asking again after a lost answer can't move anything twice. */
  const id = useRef<string>(undefined);
  const [done, setDone] = useState(false);
  useUnsavedChanges(chosen.size > 0 && !done);
  // After a reload, or Forward to a check of something else, there's nothing to check yet.
  const nothingToCheck = checking && !checked;
  useEffect(() => { if (nothingToCheck) go(from, to); });

  const choose = (key: string, on: boolean) => setChosen((before) => new Map(before).set(key, on));
  function finish(moved: string) {
    setDone(true);
    resourceRefresh.invalidate();
    budgetsChanged();
    toast.success(`Moved to ${to!.accountName}`);
    router.replace(`${page}/${moved}`);
  }

  if (checking && checked && to) return (
    <CheckMove
      id={() => id.current ??= crypto.randomUUID()} from={from} to={to} picked={checked}
      onPick={(kind: MoveKind, item, on) => {
        const key = pickKey(kind, item);
        choose(key, on);
        setChecked((before) => { const next = new Set(before); if (on) next.add(key); else next.delete(key); return next; });
      }}
      onBack={() => window.history.back()} onMoved={finish}
    />
  );
  return (
    <>
      <BackToBudgets />
      <ChooseHeading />
      <div className="nl-move-budgets">
        <label>
          From
          <NativeSelect value={from.accountId} onChange={(event) => {
            const next = own.find(({ accountId }) => accountId === Number(event.target.value))!;
            go(next, next === to ? from : to);
          }}>
            {own.map(({ accountId, accountName }) => <option key={accountId} value={accountId}>{accountName}</option>)}
          </NativeSelect>
        </label>
        <ArrowRight size={18} aria-hidden="true" />
        <label>
          To
          <NativeSelect value={to?.accountId ?? ""} onChange={(event) => go(from, own.find(({ accountId }) => accountId === Number(event.target.value)) ?? null)}>
            {!to && <option value="">Choose a budget</option>}
            {own.filter((budget) => budget !== from).map(({ accountId, accountName }) => <option key={accountId} value={accountId}>{accountName}</option>)}
          </NativeSelect>
        </label>
      </div>
      {options ? <ChooseWhatMoves options={options} from={from} to={to} chosen={chosen} picked={picked} suggested={suggested} onChoose={(key, on) => { setChecked(null); choose(key, on); }} onCheck={() => { setChecked(picked); go(from, to, "check"); }} />
        : error ? (
          <div className="nl-panel" role="alert">
            <h2>We couldn’t load what’s in {from.accountName}</h2>
            <p>Nothing changed. Check your connection and try again.</p>
            <button type="button" className="nl-primary" onClick={retry}>Try again</button>
          </div>
        ) : <ChooseSkeleton budgets={false} />}
    </>
  );
}
