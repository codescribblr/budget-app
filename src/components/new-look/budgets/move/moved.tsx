"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useFeatures } from "@/contexts/FeatureContext";
import { movedNames, namesOf, type PastMove } from "@/lib/account-moves";
import { budgetsChanged } from "@/lib/budget-accounts-cache";
import { budgetRequest, BudgetRequestError } from "@/lib/budget-request";
import { resourceRefresh } from "@/lib/resource-refresh";
import { inBudget } from "@/lib/tab-budget";
import { PageHeading } from "../../common";
import { SkeletonLine } from "../../home-skeleton";
import { SetupDialog } from "../../setup-dialog";
import { WhatMoved } from "./check";
import { BackToBudgets } from "./move-accounts";
import { MovedSkeleton } from "./skeleton";
import { count, goesAlong } from "./words";
import "./move.css";

const when = (time: string) => new Date(time).toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" });

/** A finished move: what's left to do, what went, and undo. */
export function MovedAccounts({ id }: { id: string }) {
  const [move, setMove] = useState<PastMove | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const load = useCallback(() => {
    setError(null);
    budgetRequest<PastMove>(`/api/budget-accounts/moves/${id}`).then(setMove, setError);
  }, [id]);
  useEffect(load, [load]);

  if (!move) return (
    <>
      <BackToBudgets />
      {error ? (
        <div className="nl-panel" role="alert">
          <h2>{error instanceof BudgetRequestError && error.status === 404 ? "This move isn’t here" : "We couldn’t load this move"}</h2>
          <p>{error instanceof BudgetRequestError && error.status === 404 ? "It may have been made with another login." : "Check your connection and try again."}</p>
          <button type="button" className="nl-primary" onClick={load}>Try again</button>
        </div>
      ) : <MovedSkeleton />}
    </>
  );
  const { from, to } = move.result, names = namesOf(movedNames(move.result), 4), along = goesAlong(move.result, true);
  return (
    <>
      <BackToBudgets />
      <PageHeading
        eyebrow={`${from.name} to ${to.name}`} title={move.undoneAt ? "This move was undone" : `Moved to ${to.name}`}
        description={move.undoneAt ? `${names} moved on ${when(move.movedAt)}, and went back to ${from.name} on ${when(move.undoneAt)}.` : `${names} moved on ${when(move.movedAt)}.`}
      >
        <a className="nl-primary nl-move-open" href={inBudget("/new", move.undoneAt ? from.id : to.id)}>Open {move.undoneAt ? from.name : to.name}</a>
      </PageHeading>
      <div className="nl-move-check">
        {!move.undoneAt && <Next move={move} />}
        <section className="nl-panel" aria-labelledby="moved-what">
          <h2 id="moved-what">What moved</h2>
          <WhatMoved moved={move.result.moved} />
          {along && <p>{along}</p>}
        </section>
        {!move.undoneAt && <Undo move={move} onUndone={setMove} />}
      </div>
    </>
  );
}

/** What only the person can do now. */
function Next({ move: { result: { from, to, banks, already, sameNames } } }: { move: PastMove }) {
  if (!banks.length && !already && !sameNames.length) return null;
  const done = banks.filter(({ left }) => !left).map(({ name }) => name);
  return (
    <section className="nl-panel" aria-labelledby="moved-next">
      <h2 id="moved-next">What’s next</h2>
      <ol className="nl-move-next">
        {banks.length > 0 && (
          <li>
            <div>
              <h3>Connect {namesOf(banks.map(({ name }) => name))} in {to.name}</h3>
              <p>{namesOf(banks.flatMap(({ accounts }) => accounts))} won’t update by {banks.flatMap(({ accounts }) => accounts).length === 1 ? "itself" : "themselves"} until you do. The bank may send the last few months again. Transactions you already have are marked as possible duplicates, so you can skip them.</p>
              {done.length > 0 && <p>Nothing in {from.name} uses the old {namesOf(done)} {done.length === 1 ? "connection" : "connections"} now, so you can <a href={inBudget("/new/settings/automatic-imports", from.id)}>disconnect {done.length === 1 ? "it" : "them"} there</a>.</p>}
            </div>
            <a className="nl-secondary" href={inBudget("/new/settings/automatic-imports", to.id)}>Connect a bank</a>
          </li>
        )}
        {already > 0 && (
          <li>
            <div><h3>Check for duplicates</h3><p>{count(already, "transaction looks", "transactions look")} like {already === 1 ? "one" : "ones"} {to.name} already had.</p></div>
            <a className="nl-secondary" href={inBudget("/new/transactions/duplicates", to.id)}>Find duplicates</a>
          </li>
        )}
        {sameNames.length > 0 && (
          <li>
            <div><h3>Rename {sameNames.length === 1 ? "an envelope" : "some envelopes"}</h3><p>{to.name} has two named {namesOf(sameNames)}{sameNames.length === 1 ? "" : " each"} now.</p></div>
            <a className="nl-secondary" href={inBudget("/new/budget/manage", to.id)}>Manage envelopes</a>
          </li>
        )}
      </ol>
    </section>
  );
}

/** What the server says about undoing. `twice` is what the old budget has again, such as from a restored backup. */
interface CanUndo { reasons: string[]; later: boolean; twice: string[] }

function Undo({ move, onUndone }: { move: PastMove; onUndone: (move: PastMove) => void }) {
  const { features } = useFeatures();
  const { from, to, tools } = move.result;
  const [answer, setAnswer] = useState<CanUndo | "failed" | null>(null);
  const [asking, setAsking] = useState(false);
  const check = useCallback(() => {
    setAnswer(null);
    budgetRequest<CanUndo>(`/api/budget-accounts/moves/${move.id}/undo`).then(setAnswer, () => setAnswer("failed"));
  }, [move.id]);
  useEffect(check, [check]);

  async function undo() {
    try {
      onUndone(await budgetRequest<PastMove>(`/api/budget-accounts/moves/${move.id}/undo`, {}));
    } catch (error) {
      if (error instanceof BudgetRequestError && error.status < 500) check();
      throw error;
    }
    resourceRefresh.invalidate();
    budgetsChanged();
    toast.success(`Everything is back in ${from.name}`);
  }
  const again = <button type="button" className="nl-secondary" onClick={check}>Check again</button>;
  const twice = answer && answer !== "failed" ? answer.twice : [];
  const names = tools.map((key) => features.find((feature) => feature.key === key)?.name ?? key.replaceAll("_", " "));
  return (
    <section className="nl-panel" aria-labelledby="moved-undo">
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
            <p>{answer.later ? "This can’t be undone right now." : "This can’t be undone, because something changed since:"}</p>
            <ul className="nl-move-notes">{answer.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
            {!answer.later && <p>You can still <Link href={`/new/settings/account/move?from=${to.id}&to=${from.id}`}>move accounts back to {from.name}</Link> the usual way.</p>}
            {again}
          </>
        )}
      {asking && (
        <SetupDialog title={`Move everything back to ${from.name}?`} description={`${namesOf(movedNames(move.result), 4)} leave ${to.name}, with everything that went with them.`} dirty={false} allowUnchanged canEdit saveLabel="Undo the move" onSave={undo} onClose={() => setAsking(false)}>
          <div className="nl-setup-callout">
            {twice.length
              ? <p>{from.name} already has {namesOf(twice)}, so it would have two{twice.length === 1 ? "" : " of each"}. If {twice.length === 1 ? "that one" : "those"} came from a backup, delete {twice.length === 1 ? "it" : "them"} from {from.name} first.</p>
              : <p>Both budgets go back to the numbers they’d have if this never happened.</p>}
            {names.length > 0 && <p>{namesOf(names)} {names.length === 1 ? "stays" : "stay"} on in {to.name}. You can turn {names.length === 1 ? "it" : "them"} off under Budget tools.</p>}
          </div>
        </SetupDialog>
      )}
    </section>
  );
}
