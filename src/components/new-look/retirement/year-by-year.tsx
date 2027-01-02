"use client";
import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type { RetirementFacts } from "@/lib/retirement/facts";
import { MARKET_SWING, milestones, typicalMonth } from "@/lib/retirement/insights";
import type { RetirementPlan } from "@/lib/retirement/plan";
import type { Projection } from "@/lib/retirement/project";
import { about, milestoneWords, roughly } from "@/lib/retirement/words";
import { SkeletonLine } from "../home-skeleton";
import { Ages } from "./controls";
import { costRows, ownedSeries, sourceSeries, Swatch, type Series } from "./series";
import type { ChartRow } from "./year-chart";

const YearChart = dynamic(() => import("./year-chart"), { ssr: false, loading: () => <SkeletonLine width="100%" height="100%" /> });

export type Pace = "cautious" | "expected" | "better";
const paces: { key: Pace; label: string }[] = [{ key: "cautious", label: "Slower growth" }, { key: "expected", label: "As expected" }, { key: "better", label: "Faster growth" }];

/** Every year from now on: what a month costs, where the money comes from, and what's left. */
export function YearByYear({ facts, plan, projection, pace, setPace }: { facts: RetirementFacts; plan: RetirementPlan; projection: Projection; pace: Pace; setPace: (pace: Pace) => void }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const years = useMemo(() => projection.points.map((point) => ({ point, month: typicalMonth(point) })), [projection]);
  const happens = useMemo(() => milestones(facts, plan, projection), [facts, plan, projection]);
  const first = years[0].point.age, last = years[years.length - 1].point.age, picked = Math.min(last, Math.max(first, chosen ?? plan.retirementAge));
  const sources = sourceSeries(facts, plan).filter(({ key }) => years.some(({ month }) => month.from[key] >= 0.5)), owned = ownedSeries.filter(({ key }) => years.some(({ point }) => point.own[key] >= 0.5));
  const { point, month } = years[picked - first];
  const retires = plan.retirementAge > first && plan.retirementAge <= last ? plan.retirementAge : null;
  const shared = { retires, runsOut: projection.runsOut, picked, pick: setChosen };
  const news = (when: number) => happens.filter(({ id, year }) => year === when && id !== "end").map((one) => milestoneWords(one, facts, plan, projection)).filter(({ tone }) => tone !== "held").map(({ title, amount }) => (amount ? `${title}: ${amount}` : title));
  const bare = years.find(({ point, month }) => point.retired && month.from.unmet > 0.5);
  return (
    <section className="nl-panel nl-retire-years" aria-labelledby="retire-years-title">
      <div className="nl-section-title">
        <h2 id="retire-years-title">Year by year</h2>
        <div className="nl-segmented" role="group" aria-label="How fast investments grow">{paces.map(({ key, label }) => <button type="button" key={key} aria-pressed={pace === key} onClick={() => setPace(key)}>{label}</button>)}</div>
      </div>
      <p>{pace === "expected" ? "If investments grow as expected." : `If investments grow ${MARKET_SWING} points a year ${pace === "cautious" ? "slower" : "faster"} than expected.`} Everything is in today’s dollars. Pick any bar to see that year below.</p>

      <h3>Where the money for each month comes from</h3>
      <Key series={sources} line="What a month costs" />
      <div className="nl-retire-plot" role="img" aria-label={`What a month costs at each age, and what pays for it. ${bare ? `From ${bare.point.age}, part of it isn’t covered.` : "It’s covered every year."} Every year is in the table below.`}>
        <YearChart
          {...shared} stepped series={sources} rows={years.map(({ point: { age, year }, month }) => ({ age, year, line: month.costs.total, parts: { ...month.from } }))}
          tip={(row) => <Tip row={row} news={news(row.year)} label="A month costs" value={about(row.line)} series={sources} say={about} />}
        />
      </div>

      <h3>What you’d own</h3>
      <Key series={owned} line="Net worth" />
      <div className="nl-retire-plot" role="img" aria-label={`What you’d own at each age. Net worth goes from ${roughly(years[0].point.own.netWorth)} at ${first} to ${roughly(years[years.length - 1].point.own.netWorth)} at ${last}. Every year is in the table below.`}>
        <YearChart
          {...shared} series={owned} rows={years.map(({ point: { age, year, own } }) => ({ age, year, line: own.netWorth, parts: { ...own } }))}
          tip={(row) => <Tip row={row} label="Net worth" value={roughly(row.line)} series={owned} say={roughly} />}
        />
      </div>

      <div className="nl-retire-year">
        <Ages label="Look at one year" value={picked} low={first} high={last} says={(age) => `Age ${age}`} hint={`That’s ${point.year}. ${point.retired ? "You’d be retired." : "You’d still be working."}`} onChange={setChosen} />
        <div className="nl-retire-year-sums" aria-live="polite">
          <section>
            <h4>What a month costs</h4>
            <dl>
              {costRows.filter(({ key }) => month.costs[key] >= 0.5).map(({ key, label }) => <div key={key}><dt>{label}</dt><dd>{about(month.costs[key])}</dd></div>)}
              <div data-kind="total"><dt>A month</dt><dd>{about(month.costs.total)}</dd></div>
            </dl>
            {point.costs.oneTime >= 0.5 && <p>There’s also {roughly(point.costs.oneTime)} in one-time costs that year{point.from.unmet * point.costs.oneTime > 1 ? "" : ", paid from savings"}.</p>}
          </section>
          <section>
            <h4>What pays for it</h4>
            <dl>
              {sources.filter(({ key }) => month.from[key] >= 0.5).map((series) => <div key={series.key} data-kind={series.key === "unmet" ? "bad" : undefined}><dt><Swatch of={series} />{series.label}</dt><dd>{about(month.from[series.key])}</dd></div>)}
            </dl>
            {month.extra >= 0.5 && <p>About {about(month.extra)} a month is left over and goes into savings.</p>}
            {!point.retired && point.saved >= 6 && <p>You’d also put away about {about(point.saved / 12)} a month.</p>}
          </section>
          <section>
            <h4>What you’d own</h4>
            <dl>
              {owned.filter(({ key }) => point.own[key] >= 0.5).map((series) => <div key={series.key}><dt><Swatch of={series} />{series.label}</dt><dd>{roughly(point.own[series.key])}</dd></div>)}
              {point.own.debts >= 0.5 && <div><dt>Other debts</dt><dd>{roughly(-point.own.debts)}</dd></div>}
              <div data-kind="total"><dt>Net worth</dt><dd>{roughly(point.own.netWorth)}</dd></div>
            </dl>
          </section>
        </div>
        {happens.some(({ year }) => year === point.year) && (
          <ul className="nl-retire-year-news">
            {happens.filter(({ year }) => year === point.year).map((one, index) => {
              const { title, detail } = milestoneWords(one, facts, plan, projection);
              return <li key={index}><strong>{title}.</strong> {detail}</li>;
            })}
          </ul>
        )}
      </div>

      <details className="nl-retire-table">
        <summary>See every year in a table</summary>
        <div className="nl-worth-history-scroll" tabIndex={0} role="region" aria-label="Every year">
          <table>
            <caption className="sr-only">What a month costs, what pays for it, and what you’d own, at each age</caption>
            <thead>
              <tr><th scope="col">Age</th><th scope="col">A month costs</th>{sources.map(({ key, label }) => <th scope="col" key={key}>{key === "spendable" || key === "retirement" ? `From ${label.toLowerCase()}` : label}</th>)}{owned.map(({ key, label }) => <th scope="col" key={key}>{label}</th>)}<th scope="col">Net worth</th></tr>
            </thead>
            <tbody>
              {years.map(({ point, month }) => (
                <tr key={point.age}>
                  <th scope="row">{point.age} <span>({point.year})</span></th><td>{about(month.costs.total)}</td>
                  {sources.map(({ key }) => <td key={key}>{about(month.from[key])}</td>)}{owned.map(({ key }) => <td key={key}>{roughly(point.own[key])}</td>)}<td>{roughly(point.own.netWorth)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function Key({ series, line }: { series: Series<string>[]; line: string }) {
  return (
    <ul className="nl-retire-key">
      <li><i className="is-line" aria-hidden="true" /> {line}</li>
      {series.map((one) => <li key={one.key}><Swatch of={one} /> {one.label}</li>)}
    </ul>
  );
}
function Tip({ row, news = [], label, value, series, say }: { row: ChartRow; /** What happens that year. */ news?: string[]; label: string; value: string; series: Series<string>[]; say: (amount: number) => string }) {
  return (
    <div className="nl-retire-tip">
      <strong>{row.age} years old, in {row.year}</strong>
      {news.map((one) => <p key={one}>{one}</p>)}
      <dl>
        <div data-kind="total"><dt>{label}</dt><dd>{value}</dd></div>
        {series.filter(({ key }) => row.parts[key] >= 0.5).map((one) => <div key={one.key}><dt><Swatch of={one} />{one.label}</dt><dd>{say(row.parts[one.key])}</dd></div>)}
      </dl>
    </div>
  );
}
