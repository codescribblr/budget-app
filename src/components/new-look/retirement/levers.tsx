import type { Lever } from "@/lib/retirement/insights";
import type { RetirementPlan } from "@/lib/retirement/plan";
import { effectWords, leverTitle } from "@/lib/retirement/words";
import type { Change } from "./workspace";

const MINE = 5, OTHERS = 3;

/** Ranked by what each one does on these numbers, so the top of the list is where effort pays off. */
export function Levers({ found, plan, retired, change }: { found: Lever[]; plan: RetirementPlan; retired: boolean; change: Change }) {
  const groups = [
    { title: "Things you can do", id: "retire-mine", items: found.filter(({ theirs }) => theirs).slice(0, MINE) },
    { title: "Things you can’t control", id: "retire-others", items: found.filter(({ theirs }) => !theirs).slice(0, OTHERS) },
  ].filter(({ items }) => items.length);
  if (!groups.length) return null;
  return (
    <section className="nl-retire-levers" aria-labelledby="retire-levers-title">
      <h2 id="retire-levers-title">What would change your answer most</h2>
      <div>
        {groups.map(({ title, id, items }) => (
          <section className="nl-panel" key={id} aria-labelledby={id}>
            <h3 id={id}>{title}</h3>
            <ol>
              {items.map((lever) => {
                const { title: name, detail } = leverTitle(lever, retired), { text, good } = effectWords(lever, plan);
                return (
                  <li key={lever.id}>
                    <div><strong>{name}</strong>{detail && <p>{detail}</p>}</div>
                    <span className={good ? "is-good" : "is-bad"}>{text}</span>
                    <button type="button" className="nl-secondary" aria-label={`Try it: ${name}`} onClick={() => change(lever.change)}>Try it</button>
                  </li>
                );
              })}
            </ol>
          </section>
        ))}
      </div>
    </section>
  );
}
