"use client";
import Link from "next/link";
import { useState, type KeyboardEvent } from "react";
import { ArrowRight } from "lucide-react";
import { about, axis, monthName, shortMonth } from "./format";

export type BarTone = "main" | "compare" | "quiet" | "over" | "current";
export interface MonthBar {
  month: string;
  /** Cents, or null when the month isn't counted. */
  value: number | null;
  tone: BarTone;
  note?: string;
}

/** A round number at or above the largest bar. */
function ceiling(value: number) {
  const size = 10 ** Math.floor(Math.log10(Math.max(value, 1000)));
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((n) => n * size).find((n) => n >= value)!;
}

/** Names every nth month, counting back from the newest, and gives the year where it changes. */
function nameEvery(bars: MonthBar[], every: number) {
  let year = "";
  return bars.map(({ month }, i) => {
    if (i % every !== (bars.length - 1) % every) return null;
    const changed = month.slice(0, 4) !== year;
    year = month.slice(0, 4);
    return <>{shortMonth(month)}{changed && <small>{year}</small>}</>;
  });
}

/**
 * Spending by month. One month is always picked, and its amount is written out
 * above the bars, so nothing depends on hovering. Arrow keys move between months.
 */
export function MonthBars({ bars, label, legend, plan, href }: {
  bars: MonthBar[];
  label: string;
  legend?: { tone: BarTone; label: string }[];
  plan?: number;
  href: (month: string) => string;
}) {
  const newest = bars.reduce((found, bar, i) => (bar.value !== null && bar.tone !== "current" ? i : found), bars.length - 1);
  const [picked, setPicked] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const find = (month: string | null) => bars.findIndex((bar) => bar.month === month);
  const selected = find(picked) < 0 ? newest : find(picked), shown = bars[find(hovered) < 0 ? selected : find(hovered)];
  const top = ceiling(Math.max(plan ?? 0, ...bars.map((bar) => bar.value ?? 0)));
  const height = (value: number) => `${Math.max(0, value / top) * 100}%`;
  // Two years of month names won't fit, and neither does one year on a phone.
  const every = bars.length > 13 ? 3 : 1;
  const wide = nameEvery(bars, every), narrow = nameEvery(bars, bars.length > 8 ? Math.max(2, every) : every);

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const to = { ArrowLeft: selected - 1, ArrowRight: selected + 1, Home: 0, End: bars.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = Math.min(bars.length - 1, Math.max(0, to));
    setPicked(bars[next].month);
    setHovered(null);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  }

  return (
    <div className="nl-bars">
      <p className="nl-bars-readout">
        <strong>{monthName(shown.month)}</strong>
        <span>{shown.value === null ? shown.note : about(shown.value)}</span>
        {shown.value !== null && shown.note && <span className="nl-muted">{shown.note}</span>}
        <Link href={href(shown.month)}>See transactions <ArrowRight size={13} aria-hidden="true" /></Link>
      </p>
      <div className="nl-bars-plot">
        {[1, 0.5, 0].map((share) => (
          <span key={share} className="nl-bars-tick" style={{ bottom: `${share * 100}%` }} aria-hidden="true">{axis(top * share)}</span>
        ))}
        <div className="nl-bars-months" role="group" aria-label={`${label}. Use the arrow keys to move between months.`} onKeyDown={move} onMouseLeave={() => setHovered(null)}>
          {bars.map((bar, i) => (
            <button
              key={bar.month}
              type="button"
              data-tone={bar.value === null ? "missing" : bar.tone}
              tabIndex={i === selected ? 0 : -1}
              aria-pressed={i === selected}
              aria-label={[monthName(bar.month), bar.value === null ? null : about(bar.value), bar.note].filter(Boolean).join(", ")}
              onMouseEnter={() => setHovered(bar.month)}
              onClick={() => setPicked(bar.month)}
            >
              <span className="nl-bars-bar" style={bar.value === null ? undefined : { height: height(bar.value) }} />
              <span className="nl-bars-label nl-bars-wide" aria-hidden="true">{wide[i]}</span>
              <span className="nl-bars-label nl-bars-narrow" aria-hidden="true">{narrow[i]}</span>
            </button>
          ))}
          {!!plan && <span className="nl-bars-plan" style={{ bottom: height(plan) }} aria-hidden="true" />}
        </div>
      </div>
      {(legend || !!plan) && (
        <ul className="nl-bars-legend">
          {legend?.map((item) => <li key={item.label}><i data-tone={item.tone} aria-hidden="true" />{item.label}</li>)}
          {bars.some((bar) => bar.value === null) && <li><i data-tone="missing" aria-hidden="true" />Not counted</li>}
          {!!plan && <li><i data-tone="plan" aria-hidden="true" />Plan, {about(plan)} a month</li>}
        </ul>
      )}
    </div>
  );
}
