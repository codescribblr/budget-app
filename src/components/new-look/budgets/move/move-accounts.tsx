"use client";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useBudgets } from "@/hooks/use-budgets";
import { withSuggestions, type LooseEnd, type MoveOptions } from "@/lib/account-moves";
import { movePicks, type MovePicks } from "@/lib/move-picks";
import { runningMove, type RunningMove } from "@/lib/running-move";
import { DataBoundary } from "../../budget-context";
import { PageHeading } from "../../common";
import { NativeSelect } from "../../native-select";
import { useBudgetResource } from "../../use-budget-resource";
import { CheckHeading, CheckMove } from "./check";
import { ChooseWhatMoves } from "./choose";
import { MOVE_PAGE, StillMoving, useRunningMove } from "./running";
import { CheckSkeleton, ChooseSkeleton } from "./skeleton";
import "./move.css";

export const BackToBudgets = () => <Link href="/new/settings/account" className="nl-settings-back"><ArrowLeft size={16} aria-hidden="true" /> Manage budgets</Link>;
const ChooseHeading = () => <PageHeading eyebrow="Settings · your login" title="Move accounts" description="Pick what belongs in another budget. It moves with its whole history, so nothing gets counted twice." />;

/** What's still to decide on the second step. A row stays put after it's decided. */
export interface Undecided {
  ends: ReadonlyMap<string, LooseEnd>;
  /** Transactions with no account that are split between both sides, when they were asked to come along. */
  split: number[];
}
const nothingYet: Undecided = { ends: new Map(), split: [] };
const nothingPicked = movePicks.get(undefined);

export function MoveAccounts() {
  const loading = <><BackToBudgets />{useSearchParams().get("step") === "check" ? <><CheckHeading /><CheckSkeleton /></> : <><ChooseHeading /><ChooseSkeleton /></>}</>;
  return <DataBoundary fallback={loading}><Steps loading={loading} /></DataBoundary>;
}

function Steps({ loading }: { loading: React.ReactNode }) {
  const { budgets, current, loaded, failed, load } = useBudgets();
  const router = useRouter(), params = useSearchParams(), running = useRunningMove();
  const own = budgets.filter(({ isOwner }) => isOwner);
  /**
   * Null when the address names a budget that's gone, and undefined when it names none. One that's gone is never
   * swapped for another one, because then these could end up in the wrong budget.
   */
  const named = (which: "from" | "to") => params.has(which) ? own.find(({ accountId }) => String(accountId) === params.get(which)) ?? null : undefined;
  const given = { from: named("from"), to: named("to") };
  const from = given.from === undefined ? own.find((budget) => budget === current) ?? own[0] ?? null : given.from;
  const others = own.filter((budget) => budget !== from);
  const to = given.to === undefined ? (from && others.length === 1 ? others[0] : null) : given.to === from ? null : given.to;
  /** The address holds the choice, so a reload or a shared link keeps it. */
  const go = (change: { from?: number; to?: number }, step?: "check") => {
    const next = new URLSearchParams(params.toString());
    next.delete("step");
    for (const [which, budget] of Object.entries(change)) next.set(which, String(budget));
    if (step) next.set("step", step);
    window.history[step ? "pushState" : "replaceState"](null, "", `${MOVE_PAGE}?${next}`);
  };

  const { data: options, error, retry } = useBudgetResource<MoveOptions>(from && `/api/budget-accounts/move?from=${from.accountId}`, ["balances", "envelopes", "planning"]);
  const picks = useSyncExternalStore(movePicks.subscribe, () => movePicks.get(from?.accountId), () => nothingPicked);
  const { picked, suggested } = useMemo(() => options ? withSuggestions(options, new Map(picks.chosen)) : { picked: new Set<string>(), suggested: new Set<string>() }, [options, picks.chosen]);
  const [undecided, setUndecided] = useState(nothingYet);
  /** Why the last one stopped, until they do something about it. */
  const [stopped, setStopped] = useState<RunningMove | null>(null);
  function pick(next: Partial<MovePicks>) {
    setStopped(null);
    movePicks.set(from!.accountId, { ...picks, ...next });
  }

  useEffect(() => {
    if (running?.stage === "refused") { setStopped(running); runningMove.forget(); }
    if (running?.stage === "done") router.replace(`${MOVE_PAGE}/${running.id}`);
  }, [running, router]);
  // With nothing picked in this tab, or with one of the budgets gone, there's nothing to check.
  const checking = params.get("step") === "check", nothingToCheck = checking && loaded && !running && !(from && to && picks.checked);
  useEffect(() => { if (nothingToCheck) go({}); });
  /** Whether the first step is the page before this one. */
  const cameFromList = useRef(false);
  /** Whether the check was on the page until now. */
  const wasChecking = useRef(false);
  useEffect(() => { wasChecking.current = checking && !nothingToCheck; });

  if (running && running.stage !== "refused") return <><BackToBudgets /><StillMoving move={running} /></>;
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
  if (!loaded) return loading;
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
  if (checking && from && to && picks.checked) return (
    <CheckMove
      from={from} to={to} checked={picks.checked} undecided={undecided} setUndecided={setUndecided} stopped={stopped} onSeen={() => setStopped(null)}
      onPick={(key, on) => pick({ chosen: [...new Map(picks.chosen).set(key, on)], checked: on ? [...picks.checked!, key] : picks.checked!.filter((other) => other !== key) })}
      onBack={() => { if (cameFromList.current) window.history.back(); else go({}); }}
    />
  );
  return (
    <>
      <BackToBudgets />
      <ChooseHeading />
      {stopped && <p className="nl-notice nl-move-warning" role="alert">{stopped.error}</p>}
      <div className="nl-move-budgets">
        <label>
          From
          <NativeSelect value={from?.accountId ?? ""} onChange={(event) => {
            const next = Number(event.target.value);
            setStopped(null);
            setUndecided(nothingYet);
            go({ from: next, ...(from && next === to?.accountId && { to: from.accountId }) });
          }}>
            {!from && <option value="">Choose a budget</option>}
            {own.map(({ accountId, accountName }) => <option key={accountId} value={accountId}>{accountName}</option>)}
          </NativeSelect>
        </label>
        <ArrowRight size={18} aria-hidden="true" />
        <label>
          To
          <NativeSelect value={to?.accountId ?? ""} onChange={(event) => { setStopped(null); go({ to: Number(event.target.value) }); }}>
            {!to && <option value="">Choose a budget</option>}
            {others.map(({ accountId, accountName }) => <option key={accountId} value={accountId}>{accountName}</option>)}
          </NativeSelect>
        </label>
      </div>
      {(given.from === null || given.to === null) && <p className="nl-notice nl-move-warning" role="alert">The budget these were {given.from === null ? "coming from" : "going to"} isn’t here anymore. Choose another one.</p>}
      {!from ? null : options ? (
        <ChooseWhatMoves
          options={options} from={from} to={to} chosen={new Map(picks.chosen)} picked={picked} suggested={suggested} returning={wasChecking.current}
          onChoose={(key, on) => { setUndecided(nothingYet); pick({ chosen: [...new Map(picks.chosen).set(key, on)], checked: null }); }}
          onCheck={() => { pick({ checked: [...picked] }); cameFromList.current = true; go({ from: from.accountId, to: to!.accountId }, "check"); }}
        />
      ) : error ? (
        <div className="nl-panel" role="alert">
          <h2>We couldn’t load what’s in {from.accountName}</h2>
          <p>Nothing changed. Check your connection and try again.</p>
          <button type="button" className="nl-primary" onClick={retry}>Try again</button>
        </div>
      ) : <ChooseSkeleton budgets={false} />}
    </>
  );
}
