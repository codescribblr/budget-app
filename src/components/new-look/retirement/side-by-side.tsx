import { CircleAlert } from "lucide-react";
import type { RetirementFacts } from "@/lib/retirement/facts";
import type { Standpoint } from "@/lib/retirement/insights";
import type { RetirementPlan } from "@/lib/retirement/plan";
import { currentAge } from "@/lib/retirement/project";
import { earlyWithdrawal } from "@/lib/retirement/rules";
import { about, names, roughly } from "@/lib/retirement/words";
import { costRows, ownedSeries, sourceSeries, Swatch } from "./series";

/** Today next to the day they'd stop: what they'd own, what a month would cost, and what would pay for it. */
export function SideBySide({ found, facts, plan }: { found: Standpoint[]; facts: RetirementFacts; plan: RetirementPlan }) {
  const now = currentAge(facts), last = Math.max(plan.throughAge, now);
  const heads = found.map(({ id, age }) => ({ today: { top: "Today", age: `Age ${age}` }, earliest: { top: "The earliest that works", age: age === now ? "Now" : `Age ${age}` }, picked: { top: found.length === 1 ? "Today" : age === now ? "If you stop now" : "The age you picked", age: `Age ${age}` } })[id]);
  const some = (of: (one: Standpoint) => number) => found.some((one) => Math.abs(of(one)) >= 0.5);
  const sold = found.filter(({ sold }) => sold.length);
  // Phones lay the rows out as a grid, and without these roles some of them stop reading it out as a table.
  const row = (key: string, label: React.ReactNode, of: (one: Standpoint) => React.ReactNode, kind?: "total" | "bad") => (
    <tr role="row" key={key} data-kind={kind}><th role="rowheader" scope="row">{label}</th>{found.map((one) => <td role="cell" key={one.id}>{of(one)}</td>)}</tr>
  );
  const group = (title: string) => <tr role="row" className="nl-retire-group"><th role="rowheader" scope="colgroup" colSpan={found.length + 1}>{title}</th></tr>;
  return (
    <section className="nl-panel" aria-labelledby="retire-side-title">
      <h2 id="retire-side-title">{found.length > 1 ? "What you’d have to live on" : "What you have to live on"}</h2>
      <p>{found.length > 1 ? "In today’s dollars, so you can compare them." : "This year, from your budget."}</p>
      <table role="table" className="nl-retire-side" style={{ "--columns": found.length } as React.CSSProperties}>
        <thead role="rowgroup"><tr role="row"><td role="cell" />{heads.map(({ top, age }, index) => <th role="columnheader" scope="col" key={found[index].id}><small>{top}</small> {age}</th>)}</tr></thead>
        <tbody role="rowgroup">
          {group(found.length > 1 ? "What you’d own" : "What you own")}
          {ownedSeries.filter(({ key }) => key === "spendable" || key === "retirement" || some(({ own }) => own[key])).map((series) => row(series.key, <><Swatch of={series} /><span>{series.label}<small>{series.key === "retirement" && !earlyWithdrawal(now) ? "Taxed when it comes out." : series.hint}</small></span></>, ({ own }) => roughly(own[series.key])))}
          {some(({ own }) => own.debts) && row("debts", <span>Other debts</span>, ({ own }) => roughly(-own.debts))}
          {row("worth", <span>Net worth</span>, ({ own }) => roughly(own.netWorth), "total")}
        </tbody>
        <tbody role="rowgroup">
          {group(found.length > 1 ? "What a month would cost" : "What a month costs")}
          {costRows.filter(({ key }) => some(({ month }) => month.costs[key])).map(({ key, label }) => row(key, <span>{label}</span>, ({ month }) => about(month.costs[key])))}
          {row("cost", <span>A month</span>, ({ month }) => about(month.costs.total), "total")}
        </tbody>
        <tbody role="rowgroup">
          {group(found.length > 1 ? "What would pay for it" : "What pays for it")}
          {sourceSeries(facts, plan).filter(({ key }) => some(({ month }) => month.from[key])).map((series) => row(
            series.key, <><Swatch of={series} /><span>{series.label}</span></>, ({ month }) => about(month.from[series.key]), series.key === "unmet" ? "bad" : undefined,
          ))}
          {some(({ month }) => month.extra) && row("extra", <span>Left for saving</span>, ({ month }) => about(month.extra))}
          {row("lasts", <span>How long it lasts</span>, ({ runsOut }) => runsOut === undefined ? "" : runsOut === null ? `Through ${last}` : <span className="nl-retire-out"><CircleAlert size={14} aria-hidden="true" /> Until {runsOut}</span>, "total")}
        </tbody>
      </table>
      {sold.length > 0 && <p className="nl-setup-help">{sold.map(({ age, sold: places }) => `At ${age}, this is after selling ${names(places.map((name) => ({ name })))}.`).join(" ")}</p>}
    </section>
  );
}
