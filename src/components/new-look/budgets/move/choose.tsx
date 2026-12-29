"use client";
import { useEffect, useRef } from "react";
import { pickKey, type MoveKind, type MoveOptions } from "@/lib/account-moves";
import type { BudgetEntry } from "@/lib/budget-accounts-cache";
import { amountOf, howMany, kindOrder, kindTitles, whySuggested } from "./words";

interface Item { id: number; name: string; amount: number; archived?: boolean }

/** Everything that can move, with what goes along already ticked. `returning` is when they came back from checking it. */
export function ChooseWhatMoves({ options, from, to, chosen, picked, suggested, returning, onChoose, onCheck }: {
  options: MoveOptions; from: BudgetEntry; to: BudgetEntry | null; chosen: ReadonlyMap<string, boolean>; picked: ReadonlySet<string>; suggested: ReadonlySet<string>; returning: boolean; onChoose: (key: string, on: boolean) => void; onCheck: () => void;
}) {
  const check = useRef<HTMLButtonElement>(null), cameBack = useRef(returning);
  useEffect(() => { if (cameBack.current) check.current?.focus({ preventScroll: true }); }, []);
  const kinds = kindOrder.filter((kind) => options[kind].length);
  if (!kinds.length) return <p className="nl-notice">{from.accountName} is empty, so there’s nothing to move yet.</p>;
  const row = (kind: MoveKind, item: Item) => {
    const key = pickKey(kind, item.id);
    return <Row key={key} kind={kind} item={item} on={picked.has(key)} why={suggested.has(key) && !chosen.get(key) ? whySuggested(options, picked, kind, item.id) : null} onChange={(on) => onChoose(key, on)} />;
  };
  const isSuggested = ({ id }: Item) => suggested.has(pickKey("envelopes", id));
  const along = options.envelopes.filter(isSuggested), rest = options.envelopes.filter((item) => !isSuggested(item));
  const active = rest.filter(({ archived }) => !archived), archived = rest.filter((item) => item.archived);
  const counts = Object.fromEntries(kinds.map((kind) => [kind, options[kind].filter(({ id }) => picked.has(pickKey(kind, id))).length]));
  return (
    <form className="nl-move-choose" onSubmit={(event) => { event.preventDefault(); onCheck(); }}>
      {kinds.filter((kind) => kind !== "envelopes").map((kind) => (
        <Group key={kind} title={kindTitles[kind]}>{options[kind].map((item) => row(kind, item))}</Group>
      ))}
      {along.length > 0 && <Group title="Envelopes that go with them" help={`These are used mostly with what you picked. Untick any that should stay in ${from.accountName}.`}>{along.map((item) => row("envelopes", item))}</Group>}
      {active.length > 0 && <Group title={along.length ? "Other envelopes" : "Envelopes"} help={along.length ? undefined : "Pick accounts first. The envelopes you use with them get ticked for you."}>{active.map((item) => row("envelopes", item))}</Group>}
      {archived.length > 0 && (
        <details className="nl-move-archived">
          <summary>Archived envelopes ({archived.length})</summary>
          <Group title="Archived envelopes" hideTitle>{archived.map((item) => row("envelopes", item))}</Group>
        </details>
      )}
      <div className="nl-savebar">
        <div role="status">
          <strong>{picked.size ? `Moving ${howMany(counts)}` : "Nothing picked yet"}</strong>
          <p>{!to ? "Choose which budget these go to." : picked.size ? `See what changes in ${from.accountName} and ${to.accountName} before anything moves.` : "Transactions, goals and balance history go with their account."}</p>
        </div>
        <div><button ref={check} type="submit" className="nl-primary" disabled={!picked.size || !to}>Check what changes</button></div>
      </div>
    </form>
  );
}

function Group({ title, help, hideTitle = false, children }: { title: string; help?: string; hideTitle?: boolean; children: React.ReactNode }) {
  return (
    <fieldset className="nl-move-group">
      <legend className={hideTitle ? "sr-only" : undefined}>{title}</legend>
      {help && <p className="nl-setup-help">{help}</p>}
      <div className="nl-move-rows">{children}</div>
    </fieldset>
  );
}

function Row({ kind, item, on, why, onChange }: { kind: MoveKind; item: Item; on: boolean; why: string | null; onChange: (on: boolean) => void }) {
  return (
    <label className="nl-move-row" data-on={on}>
      <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} />
      <span><strong>{item.name}</strong>{why && <small>{why}</small>}</span>
      <span className="nl-move-amount">{amountOf(kind, item.amount)}</span>
    </label>
  );
}
