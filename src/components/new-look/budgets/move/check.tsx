"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useFeatures } from "@/contexts/FeatureContext";
import { pickKey, picksFrom, type LooseEnd, type MoveKind, type MovePreview, type PastMove, type Picks } from "@/lib/account-moves";
import type { BudgetEntry } from "@/lib/budget-accounts-cache";
import { budgetRequest, BudgetRequestError } from "@/lib/budget-request";
import { cents, money } from "@/lib/new-look";
import { inBudget } from "@/lib/tab-budget";
import { useUnsavedChanges } from "../../budget-context";
import { PageHeading } from "../../common";
import { CheckSkeleton } from "./skeleton";
import { amountOf, goesAlong, goodToKnow, kindOrder, kindTitles, looseName, looseReasons, shortWarnings } from "./words";

const wait = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000));
/** With no answer from the app, the move may have gone through anyway. What's saved says which it was. */
async function wentThrough(id: string, times: number): Promise<boolean> {
  for (let left = times; left > 0; left--) {
    if (await budgetRequest<PastMove>(`/api/budget-accounts/moves/${id}`).then(() => true, () => false)) return true;
    if (left > 1) await wait(4);
  }
  return false;
}

const endKey = ({ kind, id }: Pick<LooseEnd, "kind" | "id">) => kind === "transactions" ? "transactions" : pickKey(kind, id!);

/** Both budgets before and after, what's tied to both, and the button that moves it. */
export function CheckMove({ id, from, to, picked, onPick, onBack, onMoved }: {
  id: () => string; from: BudgetEntry; to: BudgetEntry; picked: ReadonlySet<string>; onPick: (kind: MoveKind, item: number, on: boolean) => void; onBack: () => void; onMoved: (id: string) => void;
}) {
  const { features } = useFeatures();
  /** Transactions with no account that are split between both sides, when they were asked to come along. */
  const [split, setSplit] = useState<number[]>([]);
  const picks = useMemo(() => picksFrom(picked, split), [picked, split]);
  const [shown, setShown] = useState<{ picks: Picks | null; preview: MovePreview } | null>(null);
  const [problem, setProblem] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** Everything that was tied to both at some point, so a row stays put after it's decided. */
  const [ends, setEnds] = useState<ReadonlyMap<string, LooseEnd>>(new Map());
  const [moving, setMoving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const top = useRef<HTMLDivElement>(null);
  useUnsavedChanges(!!moving);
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
        setEnds((before) => {
          const now = new Map(preview.looseEnds.map((end) => [endKey(end), end]));
          const came = (key: string) => key === "transactions" ? picks.transactions.length > 0 : picked.has(key);
          return new Map([...[...before].filter(([key]) => now.has(key) || came(key)).map(([key, end]) => [key, now.get(key) ?? end] as const), ...now]);
        });
        setProblem(null);
      } catch (error) { if (active) setProblem(error as Error); }
    });
    return () => { active = false; };
  }, [picks, picked, from.accountId, to.accountId, attempt]);

  const preview = shown?.preview, ready = shown?.picks === picks && !problem;
  const stillLoose = new Set(preview?.looseEnds.map(endKey));
  const comes = (key: string) => (key === "transactions" ? split.length > 0 : picked.has(key)) && !(ready && stillLoose.has(key));
  function decide(end: LooseEnd, on: boolean) {
    setFailed(null);
    if (end.kind === "transactions") return setSplit(on ? (before) => [...before, ...end.reasons.flatMap((reason) => reason.why === "split" ? reason.ids : [])] : []);
    // With one less envelope, some of those may have nothing left to go with. They're asked about again.
    if (!on && end.kind === "envelopes") setSplit([]);
    onPick(end.kind, end.id!, on);
  }

  async function move() {
    if (moving || !ready || !preview) return;
    setFailed(null);
    setMoving("Backing up both budgets, then moving. This can take a minute, so keep this page open.");
    const move = id();
    try {
      await budgetRequest<PastMove>("/api/budget-accounts/move", { id: move, from: from.accountId, to: to.accountId, picks, check: preview.check });
      return onMoved(move);
    } catch (error) {
      const answered = error instanceof BudgetRequestError && error.status < 500;
      if (!answered) {
        const lost = !(error instanceof BudgetRequestError) || error.status > 500;
        if (lost) setMoving("We lost the connection, so we’re checking whether it went through.");
        if (await wentThrough(move, lost ? 15 : 1)) return onMoved(move);
        setFailed(lost ? "We lost the connection, and it doesn’t look like anything moved. Check your connection, then try again. Nothing can move twice." : "Something went wrong, and nothing moved. Please try again.");
      } else {
        setFailed((error as Error).message);
        // What's on the page isn't true anymore, so it can't be agreed to.
        if ((error as BudgetRequestError).code === "changed") { setShown((old) => old && { ...old, picks: null }); setAttempt((n) => n + 1); }
      }
      setMoving(null);
    }
  }

  const heading = (
    <div ref={top} tabIndex={-1} className="nl-move-top">
      <button type="button" className="nl-settings-back" onClick={onBack} disabled={!!moving}><ArrowLeft size={16} aria-hidden="true" /> Change what moves</button>
      <PageHeading eyebrow={`${from.accountName} to ${to.accountName}`} title="Check before you move" description="Nothing has moved yet. This is what would change." />
    </div>
  );
  if (!preview) return (
    <>
      {heading}
      {problem ? <Stopped problem={problem} from={from} onAgain={() => { setProblem(null); setAttempt((n) => n + 1); }} onBack={onBack} /> : <CheckSkeleton />}
    </>
  );

  const toolName = (key: string) => features.find((feature) => feature.key === key)?.name ?? key.replaceAll("_", " ");
  const notes = goodToKnow(preview, toolName), warnings = shortWarnings(preview), along = goesAlong(preview);
  return (
    <>
      {heading}
      <div className="nl-move-check" aria-busy={!ready}>
        {problem && <Stopped problem={problem} from={from} onAgain={() => { setProblem(null); setAttempt((n) => n + 1); }} onBack={onBack} />}
        <section className="nl-move-sums" aria-label="Both budgets, before and after">
          <Sums title="Available to save" from={preview.from} to={preview.to} which="available" />
          <Sums title="Net worth" from={preview.from} to={preview.to} which="netWorth" />
        </section>
        {warnings.map((warning) => <p key={warning} className="nl-notice nl-move-warning">{warning}</p>)}

        {ends.size > 0 && (
          <section className="nl-panel" aria-labelledby="move-ends">
            <h2 id="move-ends">Tied to both budgets</h2>
            <p>These stay in {from.accountName}, but they’re connected to something that moves. It’s fine to leave them. Your totals stay right either way.</p>
            <ul className="nl-move-ends">
              {[...ends].map(([key, end]) => (
                <li key={key}>
                  <fieldset disabled={!!moving}>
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
          <div>
            <div role="status">
              <strong>{moving ? "Moving…" : ready ? "Ready to move" : problem ? "Not checked yet" : "Updating the numbers…"}</strong>
              <p>{moving ?? "We back up both budgets first. You can undo it until something that moved is changed."}</p>
            </div>
            {failed && <p role="alert" className="nl-error">{failed}</p>}
          </div>
          <div>
            <button type="button" className="nl-secondary" disabled={!!moving} onClick={onBack}>Back</button>
            <button type="button" className="nl-primary" disabled={!ready || !!moving} aria-busy={!!moving} onClick={() => void move()}>{moving ? "Moving…" : `Move to ${to.accountName}`}</button>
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
