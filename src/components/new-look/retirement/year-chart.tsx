"use client";
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceArea, ResponsiveContainer, Tooltip, usePlotArea, XAxis, YAxis } from "recharts";
import type { Series } from "./series";

export interface ChartRow { age: number; year: number; /** What the line across the bars shows. */ line: number; parts: Record<string, number> }

const compact = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(value);
/** The next 1, 2, 2.5 or 5 of its size, so the scale reads in round numbers. */
function evenStep(rough: number) {
  const unit = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 2.5, 5].find((by) => by * unit >= rough) ?? 10) * unit;
}
const tick = { fill: "var(--muted-foreground)", fontSize: 11 };
const UNMET = "retire-unmet";
/** In pixels. Anything shorter reads as a stray line, so it's left to the tooltip and the table. */
const THIN = 1.5;

/** One part of a bar. There's a thin gap above each, and the last one has the rounded end. */
function Part({ x, y, width, height, fill, last }: { x: number; y: number; width: number; height: number; fill: string; last: boolean }) {
  if (!(height >= THIN) || !(width > 0)) return null;
  const gap = last ? 0 : Math.min(2, height / 2), round = last ? Math.min(4, width / 3, height) : 0, top = y + gap, bottom = y + height;
  return <path d={`M${x},${bottom}V${top + round}Q${x},${top} ${x + round},${top}H${x + width - round}Q${x + width},${top} ${x + width},${top + round}V${bottom}Z`} fill={fill} />;
}

/** An age under its bar. The word sits beside the first one, so the numbers don't run into each other on a small screen. */
const AgeMark = ({ x, y, age, first }: { x: number; y: number; age: number; first: boolean }) => (
  <g>{first && <text x={x - 9} y={y} dy="0.71em" textAnchor="end" {...tick}>Age</text>}<text x={x} y={y} dy="0.71em" textAnchor="middle" {...tick}>{age}</text></g>
);

/** About how wide the words over a line are. */
const WORDS = 86;
/** The two moments that decide the most. Each has a line, and its name on the side with room for it. */
function Moments({ ages, retires, runsOut }: { ages: number[]; retires: number | null; runsOut: number | null }) {
  const plot = usePlotArea();
  if (!plot) return null;
  const at = (age: number) => plot.x + ((age - ages[0]) * plot.width) / ages.length, end = plot.x + plot.width;
  const stop = retires === null ? null : at(retires), out = runsOut === null ? null : at(runsOut);
  const stopsLeft = stop !== null && stop > WORDS, outRight = out !== null && end - out > WORDS;
  // The stripes say it too, so its name can go when they'd run into each other.
  const clear = out !== null && (stop === null || (stopsLeft ? outRight || out - stop > WORDS : out - stop > (outRight ? 1 : 2) * WORDS));
  const mark = (x: number, says: string | null, left: boolean, color: string) => (
    <g key={x}>
      <line x1={x} x2={x} y1={plot.y} y2={plot.y + plot.height} stroke={color} strokeDasharray="2 4" />
      {says && <text x={left ? x + 1 : x - 1} y={plot.y - 8} textAnchor={left ? "end" : "start"} fill="var(--foreground)" fontSize={11}>{says}</text>}
    </g>
  );
  return <>{stop !== null && mark(stop, "You stop working", stopsLeft, "var(--muted-foreground)")}{out !== null && out !== stop && mark(out, clear ? "Money runs out" : null, !outRight, "var(--nl-negative)")}</>;
}

/** A bar for every age, made of parts, with a line across them. Loaded on its own, because charts are large. */
export default function YearChart({ rows, series, stepped = false, retires, runsOut, picked, pick, tip }: {
  rows: ChartRow[]; series: Series<string>[]; /** For an amount that holds all year. */ stepped?: boolean; retires: number | null; runsOut: number | null; picked: number; pick: (age: number) => void; tip: (row: ChartRow) => React.ReactNode;
}) {
  const tall = Math.max(1, ...rows.map(({ line, parts }) => Math.max(line, series.reduce((sum, { key }) => sum + parts[key], 0)))), deep = Math.min(0, ...rows.map(({ line }) => line));
  const step = evenStep((tall - deep) / 4), from = Math.floor(deep / step), ticks = Array.from({ length: Math.ceil(tall / step) - from + 1 }, (_, at) => (from + at) * step);
  const ages = rows.map(({ age }) => age), every = ages.length > 60 ? 10 : ages.length > 12 ? 5 : 1, marks = ages.filter((age) => age % every === 0);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart
        data={rows} syncId="retirement" accessibilityLayer={false} barCategoryGap="14%" margin={{ top: 22, right: 8, bottom: 0, left: 0 }}
        onClick={({ activeLabel }) => { const age = Number(activeLabel); if (ages.includes(age)) pick(age); }}
      >
        <defs>
          <pattern id={UNMET} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--card)" /><rect width="3" height="6" fill="var(--nl-negative)" /></pattern>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
        <XAxis dataKey="age" ticks={marks} interval={0} tickLine={false} axisLine={false} tick={({ x, y, payload: { value } }: { x: number; y: number; payload: { value: number } }) => <AgeMark {...{ x, y }} age={value} first={value === marks[0]} />} />
        <YAxis width={52} tickLine={false} axisLine={false} domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} tick={tick} tickFormatter={compact} />
        <ReferenceArea x1={picked} x2={picked} fill="var(--foreground)" fillOpacity={0.1} stroke="none" />
        {series.map(({ key, color }) => (
          <Bar
            key={key} dataKey={(row: ChartRow) => row.parts[key]} stackId="all" maxBarSize={24} isAnimationActive={false}
            shape={(props: unknown) => {
              const { payload: { parts }, x, y, width, height } = props as { payload: ChartRow; x: number; y: number; width: number; height: number };
              const top = series.filter((one) => parts[one.key] * (height / parts[key]) >= THIN).at(-1);
              return <Part {...{ x, y, width, height }} fill={key === "unmet" ? `url(#${UNMET})` : color} last={top?.key === key} />;
            }}
          />
        ))}
        {/* A little of the page behind the line keeps it readable on top of the bars. */}
        {[{ stroke: "var(--card)", strokeWidth: 5 }, { stroke: "var(--foreground)", strokeWidth: 2 }].map((line) => (
          <Line key={line.stroke} dataKey="line" type={stepped ? "step" : "linear"} {...line} dot={false} activeDot={false} isAnimationActive={false} />
        ))}
        <Moments ages={ages} retires={retires} runsOut={runsOut} />
        <Tooltip cursor={{ stroke: "var(--foreground)", strokeWidth: 1 }} content={({ active, payload }) => (active && payload?.[0] ? tip(payload[0].payload as ChartRow) : null)} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
