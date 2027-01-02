import { Pencil, Plus, Trash2 } from "lucide-react";
import type { RetirementFacts } from "@/lib/retirement/facts";
import { milestones } from "@/lib/retirement/insights";
import type { LifeEvent, RetirementPlan } from "@/lib/retirement/plan";
import type { Projection } from "@/lib/retirement/project";
import { eventWords, milestoneWords } from "@/lib/retirement/words";
import type { Change } from "./workspace";
import type { Pace } from "./year-by-year";

/** One list of what happens when: what they've planned, and what follows from it. */
export function AlongTheWay({ plan, facts, projection, pace, change, open }: { plan: RetirementPlan; facts: RetirementFacts; projection: Projection; pace: Pace; change: Change; open: (event: LifeEvent | null) => void }) {
  const found = milestones(facts, plan, projection), last = facts.birthYear + projection.points[projection.points.length - 1].age;
  const idle = plan.events.filter(({ year }) => year < facts.year || year > last).sort((a, b) => a.year - b.year);
  const actions = (event: LifeEvent, title: string) => (
    <span className="nl-retire-event-actions">
      <button type="button" className="nl-icon-button" aria-label={`Edit ${title}`} onClick={() => open(event)}><Pencil size={16} aria-hidden="true" /></button>
      <button type="button" className="nl-icon-button" aria-label={`Remove ${title}`} onClick={() => change({ events: plan.events.filter(({ id }) => id !== event.id) })}><Trash2 size={16} aria-hidden="true" /></button>
    </span>
  );
  return (
    <section className="nl-panel nl-retire-events" aria-labelledby="retire-events-title">
      <div className="nl-section-title">
        <h2 id="retire-events-title">What happens along the way</h2>
        <button type="button" className="nl-secondary" onClick={() => open(null)}><Plus size={16} aria-hidden="true" /> Add something</button>
      </div>
      {pace !== "expected" && <p>With {pace === "cautious" ? "slower" : "faster"} growth, as you picked above.</p>}
      {!plan.events.length && <p>Expecting to sell a house, get an inheritance, or pay for a wedding? Add it to see what it does.</p>}
      <ol>
        {found.map((one) => {
          const { title, detail, amount, tone } = milestoneWords(one, facts, plan, projection);
          return (
            <li key={one.id === "event" ? one.event.id : `${one.id}-${one.year}-${title}`} data-tone={tone} data-theirs={(one.id === "event" && tone !== "held") || undefined}>
              <span className="nl-retire-when"><strong>Age {one.age}</strong><small>{one.year}</small></span>
              <span className="nl-retire-what"><strong>{title}</strong>{detail && <small>{detail}</small>}</span>
              {amount && <strong className="nl-retire-sum">{amount}</strong>}
              {one.id === "event" && actions(one.event, title)}
            </li>
          );
        })}
      </ol>
      {idle.length > 0 && (
        <>
          <h3>Doesn’t change the estimate</h3>
          <ol data-idle="true">
            {idle.map((event) => {
              const { title, amount } = eventWords(event, facts, plan);
              return (
                <li key={event.id}>
                  <span className="nl-retire-when"><strong>{event.year}</strong></span>
                  <span className="nl-retire-what"><strong>{title}</strong><small>{event.year < facts.year ? "It’s already past." : `It’s after ${last}, the last year you’re planning for.`}</small></span>
                  {amount && <strong className="nl-retire-sum">{amount}</strong>}
                  {actions(event, title)}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
