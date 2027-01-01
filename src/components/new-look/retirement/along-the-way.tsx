"use client";
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { parseMoney } from "@/lib/new-look";
import type { RetirementFacts } from "@/lib/retirement/facts";
import { eventProblem, type LifeEvent, type LifeEventType, type RetirementPlan } from "@/lib/retirement/plan";
import { about, eventNames, eventWords, roughly } from "@/lib/retirement/words";
import { NativeSelect } from "../native-select";
import { SetupDialog } from "../setup-dialog";
import type { Change } from "./workspace";

/** One-time things that move the line: a sale, an inheritance, a big purchase, a cheaper life. */
export function AlongTheWay({ plan, facts, change, open }: { plan: RetirementPlan; facts: RetirementFacts; change: Change; open: (event: LifeEvent | null) => void }) {
  const events = [...plan.events].sort((a, b) => a.year - b.year);
  return (
    <section className="nl-panel nl-retire-events" aria-labelledby="retire-events-title">
      <div className="nl-section-title">
        <h2 id="retire-events-title">Along the way</h2>
        <button type="button" className="nl-secondary" onClick={() => open(null)}><Plus size={16} aria-hidden="true" /> Add something</button>
      </div>
      {!events.length ? <p>Expecting to sell a house, get an inheritance, or pay for a wedding? Add it to see what it does.</p> : (
        <ul>
          {events.map((event) => {
            const { title, amount, past } = eventWords(event, facts);
            return (
              <li key={event.id} data-past={past}>
                <span className="nl-retire-when"><strong>{event.year}</strong><small>{past ? "Already past" : `Age ${event.year - facts.birthYear}`}</small></span>
                <span>{title}{past && <small>It doesn’t change the estimate anymore.</small>}</span>
                <strong>{amount}</strong>
                <span className="nl-retire-event-actions">
                  <button type="button" className="nl-icon-button" aria-label={`Edit ${title}`} onClick={() => open(event)}><Pencil size={16} aria-hidden="true" /></button>
                  <button type="button" className="nl-icon-button" aria-label={`Remove ${title}`} onClick={() => change({ events: plan.events.filter(({ id }) => id !== event.id) })}><Trash2 size={16} aria-hidden="true" /></button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const types: LifeEventType[] = ["windfall", "one_time_expense", "liquidation", "expense_change"];
const amountLabels: Record<Exclude<LifeEventType, "liquidation">, string> = { windfall: "How much, after tax?", one_time_expense: "How much?", expense_change: "Total spending for a year" };

export function EventDialog({ event, plan, facts, change, onClose }: { event: LifeEvent | null; plan: RetirementPlan; facts: RetirementFacts; change: Change; onClose: () => void }) {
  const [initial] = useState(() => ({
    type: event?.type ?? ("windfall" as LifeEventType), year: event ? String(event.year) : String(Math.max(facts.year, facts.birthYear + plan.retirementAge)), amount: event?.amount !== undefined ? String(event.amount) : "",
    assetId: event?.assetId !== undefined ? String(event.assetId) : "", name: event?.description ?? "",
  }));
  const [draft, setDraft] = useState(initial);
  const set = (next: Partial<typeof draft>) => setDraft((before) => ({ ...before, ...next }));
  const planned = plan.events.filter(({ type, id }) => type === "liquidation" && id !== event?.id).map(({ assetId }) => assetId);
  const things = facts.holdings.filter(({ id, value }) => value > 0 && !planned.includes(id));
  const year = /^\d{4}$/.test(draft.year.trim()) ? Number(draft.year) : null, amount = parseMoney(draft.amount.replace(/[$,\s]/g, ""));
  const last = facts.birthYear + plan.throughAge;
  const today = year !== null && amount !== null && year > facts.year ? amount / (1 + plan.inflation / 100) ** (year - facts.year) : null;

  async function save() {
    if (year === null || year < facts.year || year > last) throw new Error(`Choose a year from ${facts.year} to ${last}.`);
    const next: LifeEvent = {
      id: event?.id ?? `event-${Date.now()}`, type: draft.type, year,
      ...(draft.type === "liquidation" ? { assetId: draft.assetId ? Number(draft.assetId) : undefined } : { amount: amount ?? undefined }),
      ...(draft.name.trim() ? { description: draft.name.trim() } : {}),
    };
    const problem = eventProblem(next);
    if (problem) throw new Error(problem);
    change({ events: event ? plan.events.map((other) => (other.id === event.id ? next : other)) : [...plan.events, next] });
  }
  return (
    <SetupDialog
      title={event ? "Change this" : "Add something along the way"} description="You’ll see what it does right away. It isn’t saved until you save your plan."
      dirty={JSON.stringify(draft) !== JSON.stringify(initial)} canEdit saveLabel={event ? "Update the estimate" : "Add to the estimate"} onSave={save} onClose={onClose} allowUnchanged
    >
      <label>What happens?
        <NativeSelect value={draft.type} onChange={(change) => set({ type: change.target.value as LifeEventType })}>
          {types.map((type) => <option key={type} value={type}>{eventNames[type]}</option>)}
        </NativeSelect>
      </label>
      {draft.type === "liquidation" && (
        <label>What would you sell?
          <NativeSelect value={draft.assetId} onChange={(change) => set({ assetId: change.target.value })}>
            <option value="">Choose one</option>
            {things.map(({ id, name, value }) => <option key={id} value={id}>{name} ({roughly(value)})</option>)}
          </NativeSelect>
          <small>{things.length ? "It sells for what it’s worth by then. A loan linked to it is paid off first, and any rent from it stops." : "There’s nothing in your budget to sell. Add property or other assets first."}</small>
        </label>
      )}
      <div className="nl-setup-field-grid">
        <label>What year?
          <input value={draft.year} onChange={(change) => set({ year: change.target.value })} inputMode="numeric" maxLength={4} />
          <small>{year !== null && year >= facts.year ? `You’d be about ${year - facts.birthYear}.` : " "}</small>
        </label>
        {draft.type !== "liquidation" && (
          <label>{amountLabels[draft.type]}
            <input value={draft.amount} onChange={(change) => set({ amount: change.target.value })} inputMode="decimal" placeholder={draft.type === "expense_change" ? "48000" : "25000"} />
            <small>{today !== null ? `In ${year} prices. That’s about ${about(today)} in today’s money.` : "In that year’s prices."}</small>
          </label>
        )}
      </div>
      {draft.type === "expense_change" && <p className="nl-setup-help">This is for everything you’d spend in a year, with any loan payments you’d still have. It only matters after you retire, and prices keep rising from there.</p>}
      <label>Name (optional)
        <input value={draft.name} onChange={(change) => set({ name: change.target.value })} maxLength={80} placeholder={{ windfall: "Inheritance", one_time_expense: "Wedding", liquidation: "Move somewhere smaller", expense_change: "Move somewhere cheaper" }[draft.type]} />
      </label>
    </SetupDialog>
  );
}
