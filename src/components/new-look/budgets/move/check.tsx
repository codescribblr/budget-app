"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useFeatures } from "@/contexts/FeatureContext";
import { movedNames, namesOf, pickKey, picksFrom, type LooseEnd, type MoveKind, type MovePreview, type Picks } from "@/lib/account-moves";
import { budgetsChanged, type BudgetEntry } from "@/lib/budget-accounts-cache";
import { budgetRequest, BudgetRequestError } from "@/lib/budget-request";
import { cents, money } from "@/lib/new-look";
import { runningMove, type RunningMove } from "@/lib/running-move";
import { inBudget } from "@/lib/tab-budget";
import { useBudget } from "../../budget-context";
import { PageHeading } from "../../common";
import type { Undecided } from "./move-accounts";
import { CheckSkeleton } from "./skeleton";
import { amountOf, goesAlong, goodToKnow, kindOrder, kindTitles, lookOver, looseName, looseReasons, ownWorth, shortWarnings } from "./words";

const endKey = ({ kind, id }: Pick<LooseEnd, "kind" | "id">) => kind === "transactions" ? "transactions" : pickKey(kind, id!);

export const CheckHeading = ({ budgets = "Move accounts" }: { budgets?: string }) => <PageHeading eyebrow={budgets} title="Check before you move" description="Nothing has moved yet. This is what would change." />;

/** Both budgets before and after, what's tied to both, and the button that moves it. */
export function CheckMove({ from, to, checked, undecided: { ends, split }, setUndecided, stopped, onSeen, onPick, onBack }: {
  from: BudgetEntry; to: BudgetEntry; checked: string[]; undecided: Undecided; setUndecided: (next: (before: Undecided) => Undecided) => void;
  /** Why the last one didn't go through, until they've seen it. */
  stopped: RunningMove | null; onSeen: () => void; onPick: (key: string, on: boolean) => void; onBack: () => void;
}) {
  const { features } = useFeatures(), { data: budget } = useBudget();
  const picked = useMemo(() => new Set(checked), [checked]);
  const picks = useMemo(() => picksFrom(picked, split), [picked, split]);
  const [shown, setShown] = useState<{ picks: Picks; preview: MovePreview } | null>(null);
  const [problem, setProblem] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.focus({ preventScroll: true }); window.scrollTo(0, 0); }, []);

  useEffect(() => {
    let active = true;
    // Each one holds both budgets while it runs, so they go one at a time.
    line.current = line.current.then(async () => {
      if (!active) return;
      try {
        const preview = await budgetRequest<MovePreview>("/api/budget-accounts/move/preview", { from: from.accountId, to: to.accountId, picks }, "POST", { saves: false });
        if (!active) return;
        setShown({ picks, preview });
        setUndecided((before) => {
          const now = new Map(preview.looseEnds.map((end) => [endKey(end), end]));
          const came = (key: string) => key === "transactions" ? picks.transactions.length > 0 : picked.has(key);
          return { ...before, ends: new Map([...[...before.ends].filter(([key]) => now.has(key) || came(key)).map(([key, end]) => [key, now.get(key) ?? end] as const), ...now]) };
        });
        setProblem(null);
      } catch (error) {
        if (!active) return;
        setProblem(error as Error);
        // One of the two is gone. The page looks again at which ones there are.
        if (error instanceof BudgetRequestError && error.code === "budget") budgetsChanged();
      }
    });
    return () => { active = false; };
  }, [picks, picked, from.accountId, to.accountId, attempt, setUndecided]);

  const preview = shown?.preview, ready = shown?.picks === picks && !problem;
  const stillLoose = new Set(preview?.looseEnds.map(endKey));
  const comes = (key: string) => (key === "transactions" ? split.length > 0 : picked.has(key)) && !(ready && stillLoose.has(key));
  function decide(end: LooseEnd, on: boolean) {
    onSeen();
    if (end.kind === "transactions") return setUndecided((before) => ({ ...before, split: on ? [...before.split, ...end.reasons.flatMap((reason) => reason.why === "split" ? reason.ids : [])] : [] }));
    // With one less envelope, some of those may have nothing left to go with. They're asked about again.
    if (!on && end.kind === "envelopes") setUndecided((before) => ({ ...before, split: [] }));
    onPick(endKey(end), on);
  }
  function checkAgain() {
    onSeen();
    setProblem(null);
    setAttempt((n) => n + 1);
    top.current?.focus({ preventScroll: true });
  }
  function move() {
    if (!ready || !preview) return;
    runningMove.start({
      person: budget!.userId, from: { id: from.accountId, name: from.accountName }, to: { id: to.accountId, name: to.accountName },
      picks, check: preview.check, what: namesOf(movedNames(preview)),
    });
  }

  const heading = (
    <div ref={top} tabIndex={-1} className="nl-move-top">
      <button type="button" className="nl-settings-back" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /> Change what moves</button>
      <CheckHeading budgets={`${from.accountName} to ${to.accountName}`} />
      {stopped && stopped.error !== problem?.message && <p className="nl-notice nl-move-warning" role="alert">{stopped.error}{stopped.code === "changed" && " Here are the new numbers."}</p>}
      {problem && <Stopped problem={problem} from={from} onAgain={checkAgain} onBack={onBack} />}
    </div>
  );
  if (!preview) return <>{heading}{!problem && <CheckSkeleton />}</>;

  const toolName = (key: string) => features.find((feature) => feature.key === key)?.name ?? key.replaceAll("_", " ");
  const notes = goodToKnow(preview, toolName), warnings = shortWarnings(preview), worth = ownWorth(preview), along = goesAlong(preview), look = lookOver(warnings.length, ends.size);
  return (
    <>
      {heading}
      <div className="nl-move-check" aria-busy={!ready}>
        <section className="nl-move-sums" aria-label="Both budgets, before and after">
          <Sums title="Available to save" from={preview.from} to={preview.to} which="available" />
          <Sums title="Net worth" from={preview.from} to={preview.to} which="netWorth" />
        </section>
        {worth && <p className="nl-notice">{worth}</p>}
        {warnings.map((warning) => <p key={warning} className="nl-notice nl-move-warning">{warning}</p>)}

        {ends.size > 0 && (
          <section className="nl-panel" aria-labelledby="move-ends">
            <h2 id="move-ends">Tied to both budgets</h2>
            <p>These stay in {from.accountName}, but they’re connected to something that moves. It’s fine to leave them. Your totals stay right either way.</p>
            <ul className="nl-move-ends">
              {[...ends].map(([key, end]) => (
                <li key={key}>
                  <fieldset>
                    <legend><strong>{looseName(end)}</strong>{end.amount !== null && <span>{amountOf(end.kind as MoveKind, end.amount)}</span>}</legend>
                    {looseReasons(end, from.accountName, to.accountName).map((reason) => <p key={reason}>{reason}</p>)}
                    <div className="nl-move-decide">
                      {[false, true].map((on) => (
                        <label key={String(on)} data-on={comes(key) === on}>
                          <input type="radio" name={`move-${key}`} checked={comes(key) === on} onChange={() => decide(end, on)} />
                          {on ? "Move it too" : "Leave it"}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="nl-panel" aria-labelledby="move-what">
          <h2 id="move-what">What moves</h2>
          <WhatMoved moved={preview.moved} />
          {along && <p>{along}</p>}
        </section>

        {notes.length > 0 && (
          <section className="nl-panel" aria-labelledby="move-notes">
            <h2 id="move-notes">Good to know</h2>
            <ul className="nl-move-notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>
          </section>
        )}

        <div className="nl-savebar">
          <div role="status">
            <strong>{ready ? look || "Ready to move" : problem ? "Not checked yet" : "Updating the numbers…"}</strong>
            <p>We back up both budgets before anything moves. You can undo it until something that moved is changed.</p>
          </div>
          <div>
            <button type="button" className="nl-secondary" onClick={onBack}>Back</button>
            <button type="button" className="nl-primary" disabled={!ready} onClick={move}>Move to {to.accountName}</button>
          </div>
        </div>
      </div>
    </>
  );
}

function Stopped({ problem, from, onAgain, onBack }: { problem: Error; from: BudgetEntry; onAgain: () => void; onBack: () => void }) {
  const { code, waiting } = (problem instanceof BudgetRequestError ? problem.answer ?? {} : {}) as { code?: string; waiting?: { name: string; count: number }[] };
  return (
    <div className="nl-panel" role="alert">
      <h2>{code === "waiting" ? "Finish these imports first" : code ? "This can’t move right now" : "We couldn’t check this move"}</h2>
      <p>{code ? problem.message : "Nothing changed. Check your connection, then try again."}</p>
      {waiting && <ul className="nl-move-notes">{waiting.map(({ name, count }) => <li key={name}><strong>{name}</strong>: {count.toLocaleString("en-US")} waiting</li>)}</ul>}
      <div className="nl-form-actions">
        <button type="button" className="nl-secondary" onClick={onBack}>Change what moves</button>
        {code === "waiting" && <Link className="nl-secondary" href={inBudget("/new/imports", from.accountId)} target="_blank">Open imports in a new tab</Link>}
        {code !== "gone" && <button type="button" className="nl-primary" onClick={onAgain}>Check again</button>}
      </div>
    </div>
  );
}

function Sums({ title, from, to, which }: { title: string; from: MovePreview["from"]; to: MovePreview["to"]; which: "available" | "netWorth" }) {
  const row = (name: string, before: number, after: number) => (
    <tr key={name} data-changed={cents(before) !== cents(after)}><th scope="row">{name}</th><td>{money(before)}</td><td>{money(after)}</td></tr>
  );
  return (
    <table className="nl-panel">
      <caption>{title}</caption>
      <thead><tr><td /><th scope="col">Now</th><th scope="col">After</th></tr></thead>
      <tbody>
        {row(from.name, from.before[which], from.after[which])}
        {row(to.name, to.before[which], to.after[which])}
      </tbody>
      <tfoot>{row("Together", from.before[which] + to.before[which], from.after[which] + to.after[which])}</tfoot>
    </table>
  );
}

export function WhatMoved({ moved }: { moved: MovePreview["moved"] }) {
  return (
    <dl className="nl-move-what">
      {kindOrder.filter((kind) => moved[kind].length).map((kind) => (
        <div key={kind}>
          <dt>{kindTitles[kind]}</dt>
          <dd>{moved[kind].map(({ name }) => name).join(", ")}</dd>
        </div>
      ))}
    </dl>
  );
}
