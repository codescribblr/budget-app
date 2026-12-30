"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useFeatures } from "@/contexts/FeatureContext";
import { movedNames, namesOf, type MoveDetails, type MoveNext, type MoveResult } from "@/lib/account-moves";
import { budgetsChanged } from "@/lib/budget-accounts-cache";
import { budgetRequest, BudgetRequestError } from "@/lib/budget-request";
import { resourceRefresh } from "@/lib/resource-refresh";
import { runningMove } from "@/lib/running-move";
import { inBudget } from "@/lib/tab-budget";
import { PageHeading } from "../../common";
import { SkeletonLine } from "../../home-skeleton";
import { SetupDialog } from "../../setup-dialog";
import { useResourceVersion } from "../../use-resource-version";
import { WhatMoved } from "./check";
import { BackToBudgets } from "./move-accounts";
import { useRunningMove } from "./running";
import { MovedSkeleton } from "./skeleton";
import { count, goesAlong, moment, shortAfterUndo } from "./words";
import "./move.css";

/** A finished move: what's left to do, what went, and undo. */
export function MovedAccounts({ id }: { id: string }) {
  const running = useRunningMove(), version = useResourceVersion("settings", "balances", "envelopes", "transactions");
  const [move, setMove] = useState<MoveDetails | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  // This page says how it went.
  useEffect(() => { if (running?.id === id && running.stage === "done") runningMove.forget(); }, [running, id]);
  // What's loaded stays while it's checked again.
  useEffect(() => {
    let active = true;
    setError(null);
    budgetRequest<MoveDetails>(`/api/budget-accounts/moves/${id}`).then((next) => { if (active) setMove(next); }, (failed: Error) => { if (active) setError(failed); });
    return () => { active = false; };
  }, [id, version, attempt]);

  if (!move) return (
    <>
      <BackToBudgets />
      {error ? (
        <div className="nl-panel" role="alert">
          <h2>{error instanceof BudgetRequestError && error.status === 404 ? "This move isn’t here" : "We couldn’t load this move"}</h2>
          <p>{error instanceof BudgetRequestError && error.status === 404 ? "It may have been made with another login." : "Check your connection and try again."}</p>
          <button type="button" className="nl-primary" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      ) : <MovedSkeleton />}
    </>
  );
  const { from, to } = move.result, names = namesOf(movedNames(move.result), 4), along = goesAlong(move.result, true);
  const side = move.undoneAt ? "from" : "to";
  return (
    <>
      <BackToBudgets />
      <div ref={top} tabIndex={-1} className="nl-move-top">
        <PageHeading
          eyebrow={`${from.name} to ${to.name}`} title={move.undoneAt ? "This move was undone" : `Moved to ${to.name}`}
          description={move.undoneAt ? `${names} moved on ${moment(move.movedAt)}, and went back to ${from.name} on ${moment(move.undoneAt)}.` : `${names} moved on ${moment(move.movedAt)}.`}
        >
          {!move.gone.includes(side) && <a className="nl-primary nl-move-open" href={inBudget("/new", move.result[side].id)}>Open {move.result[side].name}</a>}
        </PageHeading>
      </div>
      <div className="nl-move-check">
        {move.next && <Next move={move.result} next={move.next} />}
        <section className="nl-panel" aria-labelledby="moved-what">
          <h2 id="moved-what">What moved</h2>
          <WhatMoved moved={move.result.moved} />
          {along && <p>{along}</p>}
        </section>
        {!move.undoneAt && <Undo move={move} version={version} onUndone={(next) => { setMove(next); setTimeout(() => top.current?.focus({ preventScroll: true })); window.scrollTo(0, 0); }} />}
      </div>
    </>
  );
}

/** What only the person can do now. What's done drops out. */
function Next({ move: { from, to }, next: { banks, unused, already, sameNames, values } }: { move: MoveResult; next: MoveNext }) {
  const waiting = banks.flatMap(({ accounts }) => accounts), bankPage = "/new/settings/automatic-imports";
  const steps = [
    waiting.length > 0 && {
      title: `Connect ${namesOf(banks.map(({ name }) => name))} in ${to.name}`, link: inBudget(bankPage, to.id), label: "Connect a bank",
      text: `${namesOf(waiting)} won’t update by ${waiting.length === 1 ? "itself" : "themselves"} until you do. The bank may send the last few months again. Transactions you already have are marked as possible duplicates, so you can skip them.`,
    },
    unused.length > 0 && {
      title: `Disconnect ${namesOf(unused)} from ${from.name}`, link: inBudget(bankPage, from.id), label: "Bank connections",
      text: `Nothing in ${from.name} uses ${unused.length === 1 ? "that connection" : "those connections"} anymore.`,
    },
    values.length > 0 && {
      title: `Add your RentCast key in ${to.name}`, link: inBudget("/new/settings/integrations", to.id), label: "Add the key",
      text: `${namesOf(values)} won’t get new values by ${values.length === 1 ? "itself" : "themselves"} until you do.`,
    },
    already > 0 && {
      title: "Check for duplicates", link: inBudget("/new/transactions/duplicates", to.id), label: "Find duplicates",
      text: `${count(already, "transaction looks", "transactions look")} like ${already === 1 ? "one" : "ones"} ${to.name} already had.`,
    },
    sameNames.length > 0 && {
      title: `Rename ${sameNames.length === 1 ? "an envelope" : "some envelopes"}`, link: inBudget("/new/budget/manage", to.id), label: "Manage envelopes",
      text: `${to.name} has two named ${namesOf(sameNames)}${sameNames.length === 1 ? "" : " each"} now.`,
    },
  ].filter((step) => !!step);
  if (!steps.length) return null;
  return (
    <section className="nl-panel" aria-labelledby="moved-next">
      <h2 id="moved-next">What’s next</h2>
      <p>Look over both budgets first. Once you start on these, you may not be able to undo the move.</p>
      <ol className="nl-move-next">
        {steps.map(({ title, text, link, label }) => (
          <li key={title}>
            <div><h3>{title}</h3><p>{text}</p></div>
            <a className="nl-secondary" href={link}>{label}</a>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What the server says about undoing. `twice` is what the old budget has again, such as from a restored backup, `short` is the budgets whose envelopes would hold more than their accounts do, and `undone` is there when it went back already. */
interface CanUndo { reasons: string[]; later: boolean; twice: string[]; short: { name: string; by: number }[]; undone?: MoveDetails }
/** Whether it went back, when the answer got lost. It can still be on its way, so this asks a few times. */
async function wentBack(id: string): Promise<MoveDetails | null> {
  for (let left = 8; left > 0; left--) {
    await new Promise((done) => setTimeout(done, 4000));
    const now = await budgetRequest<MoveDetails>(`/api/budget-accounts/moves/${id}`).catch(() => null);
    if (now?.undoneAt) return now;
  }
  return null;
}

function Undo({ move, version, onUndone }: { move: MoveDetails; version: number; onUndone: (move: MoveDetails) => void }) {
  const { features } = useFeatures();
  const { from, to, tools } = move.result;
  const [answer, setAnswer] = useState<CanUndo | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [asking, setAsking] = useState(false);
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    let active = true;
    // It tries the whole undo and takes it back, so one at a time.
    line.current = line.current.then(async () => {
      if (!active) return;
      const next = await budgetRequest<CanUndo>(`/api/budget-accounts/moves/${move.id}/undo`).catch(() => "failed" as const);
      if (!active) return;
      if (next !== "failed" && next.undone) onUndone(next.undone);
      else setAnswer((last) => next === "failed" && last ? last : next);
    });
    return () => { active = false; };
  }, [move.id, version, attempt]);
  const check = useCallback(() => { setAnswer(null); setAttempt((n) => n + 1); section.current?.focus({ preventScroll: true }); }, []);

  async function undo() {
    let undone: MoveDetails | null;
    try {
      undone = await budgetRequest<MoveDetails>(`/api/budget-accounts/moves/${move.id}/undo`, {});
    } catch (error) {
      if (error instanceof BudgetRequestError && (error.code || error.status < 500)) {
        setAttempt((n) => n + 1);
        throw error;
      }
      undone = await wentBack(move.id);
      if (!undone) throw new Error("We lost the connection, so we can’t tell yet if everything went back. Check your connection, then try again. Nothing can go back twice.");
    }
    onUndone(undone);
    resourceRefresh.invalidate();
    budgetsChanged();
    toast.success(`Everything is back in ${from.name}`);
  }
  const again = <button type="button" className="nl-secondary" onClick={check}>Check again</button>;
  const { twice, short } = answer && answer !== "failed" ? answer : { twice: [], short: [] };
  const names = tools.map((key) => features.find((feature) => feature.key === key)?.name ?? key.replaceAll("_", " "));
  const moved = movedNames(move.result);
  return (
    <section ref={section} tabIndex={-1} className="nl-panel nl-move-undo" aria-labelledby="moved-undo">
      <h2 id="moved-undo">Undo</h2>
      {answer === null ? <p role="status" aria-label="Checking whether this can be undone"><SkeletonLine width="70%" height={14} /></p>
        : answer === "failed" ? <><p>We couldn’t check whether this can be undone.</p>{again}</>
        : !answer.reasons.length ? (
          <>
            <p>This puts everything back the way it was. You can do it until something that moved is changed.</p>
            <button type="button" className="nl-secondary" onClick={() => setAsking(true)}>Undo this move</button>
          </>
        ) : (
          <>
            <p>{answer.later ? "This can’t be undone right now." : move.gone.length ? "This can’t be undone:" : "This can’t be undone, because something changed since:"}</p>
            <ul className="nl-move-notes">{answer.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
            {!answer.later && !move.gone.length && <p>You can still <Link href={`/new/settings/account/move?from=${to.id}&to=${from.id}`}>move accounts back to {from.name}</Link> the usual way. To get {from.name} exactly as it was, then <Link href={inBudget("/new/settings/backup", from.id)}>restore the backup</Link> we made right before this move.</p>}
            {again}
          </>
        )}
      {asking && (
        <SetupDialog title={`Move everything back to ${from.name}?`} description={`${namesOf(moved, 4)} will go from ${to.name} back to ${from.name}, with everything that went along.`} dirty={false} allowUnchanged canEdit saveLabel="Undo the move" onSave={undo} onClose={() => setAsking(false)}>
          <div className="nl-setup-callout">
            {twice.length
              ? <p>{from.name} already has {namesOf(twice)}, so it would have two{twice.length === 1 ? "" : " of each"}. If {twice.length === 1 ? "that one" : "those"} came from a backup, delete {twice.length === 1 ? "it" : "them"} from {from.name} first.</p>
              : !short.length && <p>Both budgets go back to the numbers they’d have if this never happened.</p>}
            {short.map((budget) => <p key={budget.name}>{shortAfterUndo(budget)}</p>)}
            {names.length > 0 && <p>{namesOf(names)} {names.length === 1 ? "stays" : "stay"} on in {to.name}. You can turn {names.length === 1 ? "it" : "them"} off under Budget tools.</p>}
          </div>
        </SetupDialog>
      )}
    </section>
  );
}
