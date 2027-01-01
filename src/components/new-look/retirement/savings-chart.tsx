"use client";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { MARKET_SWING, type Outlook } from "@/lib/retirement/insights";
import type { RetirementPlan } from "@/lib/retirement/plan";
import { about, roughly } from "@/lib/retirement/words";

const compact = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(value);

/** The next 1, 2, 2.5 or 5 of its size, so the scale reads in round numbers. */
function evenStep(rough: number) {
  const unit = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 2.5, 5].find((by) => by * unit >= rough) ?? 10) * unit;
}

/** One line for what to expect, a band for how far off it could be, and a dashed line for how it was before they tried something. */
export function SavingsChart({ now, before, plan }: { now: Outlook; before: Outlook | null; plan: RetirementPlan }) {
  const rows = now.expected.points.map((point, at) => ({
    age: point.age, year: point.year, expected: point.savings, range: [now.cautious.points[at].savings, now.better.points[at].savings] as [number, number],
    saved: before?.expected.points[at]?.savings ?? null, out: point.living + point.loans + point.oneTime + point.tax, retired: point.retired,
  }));
  const first = rows[0], last = rows[rows.length - 1], retires = rows.find(({ retired }) => retired)?.age;
  const top = Math.max(...rows.map(({ expected }) => expected));
  // Strong growth for decades would flatten everything else, so the band is cut off well above the line.
  const highest = Math.max(...rows.map(({ range }) => range[1]), before ? Math.max(...rows.map(({ saved }) => saved ?? 0)) : 0);
  const step = evenStep(Math.max(1_000, Math.min(highest, top * 2)) / 4), ceiling = step * 4;
  const runsOut = now.expected.runsOut;
  /** Two labels this close would print on top of each other, so each moves to its own side. */
  const close = runsOut !== null && retires !== undefined && runsOut - retires < (last.age - first.age) * 0.15;
  const label = (value: string, dx: number) => ({ value, position: "top" as const, fill: "var(--foreground)", fontSize: 11, dx: close ? dx : 0 });
  const summary = `Your savings start at ${roughly(first.expected)} and ${runsOut === null ? `are about ${roughly(last.expected)} at ${last.age}` : `run out around ${runsOut}`} if investments grow as expected.`;
  return (
    <section className="nl-panel nl-retire-chart" aria-labelledby="retire-chart-title">
      <h2 id="retire-chart-title">Your savings as you get older</h2>
      <ul className="nl-retire-key">
        <li><i className="is-line" aria-hidden="true" /> As expected</li>
        <li><i className="is-band" aria-hidden="true" /> {MARKET_SWING} points a year slower or faster</li>
        {before && <li><i className="is-saved" aria-hidden="true" /> Before your changes</li>}
      </ul>
      <div className="nl-retire-plot" role="img" aria-label={`${summary} Every year is in the table below.`}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 24, right: 24, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
            <XAxis dataKey="age" type="number" domain={["dataMin", "dataMax"]} tickLine={false} axisLine={false} minTickGap={28} allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
            <YAxis width={56} tickLine={false} axisLine={false} domain={[0, ceiling]} ticks={[0, 1, 2, 3, 4].map((at) => at * step)} allowDataOverflow tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={compact} />
            <Area dataKey="range" type="monotone" stroke="none" fill="var(--chart-1)" fillOpacity={0.18} isAnimationActive={false} activeDot={false} />
            {before && <Line dataKey="saved" type="monotone" stroke="var(--muted-foreground)" strokeWidth={2} strokeDasharray="5 5" dot={false} activeDot={false} isAnimationActive={false} />}
            <Line dataKey="expected" type="monotone" stroke="var(--chart-1)" strokeWidth={2.5} dot={false} isAnimationActive={false} activeDot={{ r: 5, fill: "var(--chart-1)", stroke: "var(--card)", strokeWidth: 2 }} />
            {retires !== undefined && retires > first.age && <ReferenceLine x={retires} stroke="var(--muted-foreground)" strokeDasharray="2 4" label={label("Retire", -20)} />}
            {runsOut !== null && <ReferenceLine x={runsOut} stroke="var(--nl-negative)" strokeDasharray="2 4" label={label("Runs out", 26)} />}
            <Tooltip content={({ active, payload }) => {
              const row = payload?.[0]?.payload as (typeof rows)[number] | undefined;
              return active && row ? (
                <div className="nl-worth-tooltip">
                  <strong>{row.age} years old, in {row.year}</strong>
                  <span>{roughly(row.expected)}</span>
                  <small>{roughly(row.range[0])} to {roughly(row.range[1])}</small>
                  {row.saved !== null && <small>Before your changes: {roughly(row.saved)}</small>}
                </div>
              ) : null;
            }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="nl-setup-help">Age along the bottom. Counts money you could spend, in today’s dollars, so your home isn’t in it{plan.events.some(({ type }) => type === "liquidation") ? " unless you sell it" : ""}.{highest > ceiling ? " With faster growth it goes off the top." : ""}</p>
      <details className="nl-retire-table">
        <summary>See every year</summary>
        <div className="nl-worth-history-scroll" tabIndex={0} role="region" aria-label="Savings each year">
          <table>
            <caption className="sr-only">Savings at the start of each year, and what goes out after retiring</caption>
            <thead><tr><th scope="col">Age</th><th scope="col">As expected</th><th scope="col">Slower growth</th><th scope="col">Faster growth</th><th scope="col">Spent that year</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.age}><th scope="row">{row.age} <span>({row.year})</span></th><td>{about(row.expected)}</td><td>{about(row.range[0])}</td><td>{about(row.range[1])}</td><td>{row.out > 0 ? about(row.out) : "Working"}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
