"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Equal, Mail, Store } from "lucide-react";
import type { Coverage } from "@/lib/spending-history/coverage";
import { monthEnd, type SpendingLedger } from "@/lib/spending-history/ledger";
import { spendingTrends, trendRanges, trendWindow, usualWindow, type Against, type TrendRange, type TrendRow, type VisitChange } from "@/lib/spending-history/trends";
import { NativeSelect } from "../native-select";
import { about, activity, count, dateOf, dayName, exact, list, monthActivity, monthName, purchase, span } from "./format";
import { CountingRule, CoverageNotes, NotEnough, notCounted } from "./history";
import { MonthBars, type MonthBar } from "./month-bars";
import { changeReport, ReportLink } from "./navigation";

const againsts: { value: Against; label: string }[] = [
  { value: "year", label: "a year earlier" },
  { value: "before", label: "the months before" },
];

/** Whole visits when that shows the change, otherwise one decimal. */
function visitWords(visits: VisitChange) {
  const exactly = Math.round(visits.visitsBefore) === Math.round(visits.visitsNow) ? 1 : 0;
  const times = (n: number) => n.toFixed(exactly).replace(/\.0$/, "");
  const often = `${times(visits.visitsNow)} purchases a month, ${visits.visitsNow > visits.visitsBefore ? "up" : "down"} from ${times(visits.visitsBefore)}`;
  const each = `about ${about(visits.eachNow)} each time, ${visits.eachNow > visits.eachBefore ? "up" : "down"} from ${about(visits.eachBefore)}`;
  return visits.cause === "often" ? often : visits.cause === "each" ? each : `${often}, and ${each}`;
}
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/** What's behind a change, in a sentence. */
function reason(row: TrendRow, months: string[]) {
  if (row.since !== null) return `New since ${monthName(months[row.since])}`;
  if (row.until !== null) return `Nothing since ${monthName(months[row.until])}`;
  if (row.visits) return capital(visitWords(row.visits));
  const [first, second] = row.drivers;
  if (!first) return "Spread across several merchants";
  if (second) return `Mostly ${first.name} (${about(Math.abs(first.change))}) and ${second.name} (${about(Math.abs(second.change))})`;
  return first.visits ? `Mostly ${first.name}: ${visitWords(first.visits)}` : `Mostly ${first.name}, ${row.change > 0 ? "new" : "stopped"} in this time`;
}

function Rows({ title, rows, most, ledger, recent }: { title: string; rows: TrendRow[]; most: number; ledger: SpendingLedger; recent: string[] }) {
  const [all, setAll] = useState(false);
  const id = title.toLowerCase().replaceAll(" ", "-");
  if (!rows.length) return null;
  return (
    <section className="nl-panel nl-trend-list" aria-labelledby={id}>
      <div className="nl-section-title"><h2 id={id}>{title}</h2><span className="nl-muted">In an average month</span></div>
      <ul>
        {(all ? rows : rows.slice(0, 6)).map((row) => (
          <li key={row.key}>
            <div className="nl-trend-name">
              {row.envelopeId ? (
                <ReportLink to={{ view: "envelope", categoryId: String(row.envelopeId) }}>{row.name}</ReportLink>
              ) : (
                <Link href={activity({ start: `${recent[0]}-01`, end: monthEnd(recent[recent.length - 1]), merchant: row.envelopeId === undefined ? row : null, type: row.envelopeId === null ? "expense" : undefined })}>{row.name}</Link>
              )}
              {row.archived && <span className="nl-tag">Archived</span>}
              <small>{reason(row, ledger.months)}</small>
            </div>
            <div className="nl-trend-change">
              <strong>{about(Math.abs(row.change))} {row.change > 0 ? "more" : "less"}</strong>
              <small>{about(row.before)} → {about(row.now)}{row.percent !== null && ` · ${Math.abs(row.percent)}%`}</small>
            </div>
            <div className="nl-meter" aria-hidden="true"><span style={{ width: `${(Math.abs(row.change) / most) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
      {rows.length > 6 && <button className="nl-report-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</button>}
    </section>
  );
}

export function TrendsReport({ ledger, coverage, params }: { ledger: SpendingLedger; coverage: Coverage; params: URLSearchParams }) {
  const by = params.get("by") === "merchant" ? "merchant" : "envelope";
  const range = trendRanges.find((n) => String(n) === params.get("range")), against = againsts.find((a) => a.value === params.get("against"))?.value;
  const window = useMemo(() => {
    const usual = usualWindow(coverage);
    if (!usual || (!range && !against)) return usual;
    // Keep what was chosen. Only the other half falls back to what the history allows.
    const ranges = range ? [range] : [usual.range, ...trendRanges], ways = against ? [against] : (["year", "before"] as const);
    return ranges.flatMap((r) => ways.map((way) => trendWindow(coverage, r, way))).find(Boolean) ?? usual;
  }, [coverage, range, against]);
  const trends = useMemo(() => window && spendingTrends(ledger, window, by), [ledger, window, by]);
  if (!window || !trends)
    return (
      <NotEnough title="Trends need a little more history">
        You have {count(coverage.states.filter((s) => s === "counted").length, "complete month")} so far. With five or six, this shows what’s getting more or less expensive, and why.
      </NotEnough>
    );

  const { total } = trends, steadyTotal = total.percent !== null && Math.abs(total.percent) < 3;
  const months = (at: number[]) => at.map((i) => ledger.months[i]), recent = months(window.recent), earlier = months(window.earlier);
  const first = Math.max(0, coverage.states.findIndex((s) => s !== "before"));
  const inRecent = new Set(window.recent), inEarlier = new Set(window.earlier);
  const bars = coverage.states.slice(first).map((state, i): MonthBar => {
    const at = first + i;
    return state === "counted"
      ? { month: ledger.months[at], value: total.months[at], tone: inRecent.has(at) ? "main" : inEarlier.has(at) ? "compare" : "quiet" }
      : { month: ledger.months[at], value: null, tone: "quiet", note: notCounted[state] };
  });
  const Icon = steadyTotal ? Equal : total.change > 0 ? ArrowUpRight : ArrowDownRight;
  const most = Math.max(...[...trends.up, ...trends.down].map((row) => Math.abs(row.change)));
  const moved = [[trends.up, "more"], [trends.down, "less"]] as const;
  const can = (r: TrendRange, a: Against) => !!trendWindow(coverage, r, a);

  return (
    <>
      <div className="nl-report-controls">
        <div className="nl-segmented" role="group" aria-label="Show changes by">
          <button aria-pressed={by === "envelope"} onClick={() => changeReport({ by: null }, { replace: true })}><Mail size={15} aria-hidden="true" />Envelopes</button>
          <button aria-pressed={by === "merchant"} onClick={() => changeReport({ by: "merchant" }, { replace: true })}><Store size={15} aria-hidden="true" />Merchants</button>
        </div>
        <NativeSelect aria-label="Months to compare" value={window.range} onChange={(e) => changeReport({ range: e.target.value, against: can(Number(e.target.value) as TrendRange, window.against) ? window.against : null }, { replace: true })}>
          {trendRanges.map((n) => <option key={n} value={n} disabled={!can(n, "year") && !can(n, "before")}>Last {n} months</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Compare with" value={window.against} onChange={(e) => changeReport({ range: String(window.range), against: e.target.value }, { replace: true })}>
          {againsts.map(({ value, label }) => <option key={value} value={value} disabled={!can(window.range, value)}>vs. {label}</option>)}
        </NativeSelect>
      </div>
      <section className="nl-review-hero nl-report-answer">
        <div>
          <p className="nl-eyebrow">An average month, {span(recent)}</p>
          <strong className="nl-position-total">{about(total.now)}</strong>
          <span className="nl-report-direction">
            <Icon size={23} aria-hidden="true" />
            <strong>{steadyTotal ? "Holding steady" : `${about(Math.abs(total.change))} a month ${total.change > 0 ? "more" : "less"}`}</strong>
          </span>
          <p>
            It was {about(total.before)} in {window.against === "year" ? "the same months a year earlier" : "the months before"}
            {total.percent !== null && !steadyTotal && `, so that’s ${Math.abs(total.percent)}% ${total.change > 0 ? "more" : "less"}`}.
          </p>
          {moved.some(([rows]) => rows.length > 0) && (
            <p>{list(moved.flatMap(([rows, word]) => (rows.length ? [`${count(rows.length, by)} ${rows.length === 1 ? "costs" : "cost"} ${about(rows.reduce((sum, row) => sum + Math.abs(row.change), 0))} ${word}`] : [])))}.</p>
          )}
        </div>
        <MonthBars
          bars={bars}
          label="Spending each month"
          href={(month) => monthActivity(month)}
          legend={[{ tone: "main", label: span(recent) }, { tone: "compare", label: span(earlier) }]}
        />
      </section>
      <CoverageNotes ledger={ledger} coverage={coverage} from={window.earlier[0]} />
      <Rows key={`up-${by}`} title="Costing more" rows={trends.up} {...{ most, ledger, recent }} />
      <Rows key={`down-${by}`} title="Costing less" rows={trends.down} {...{ most, ledger, recent }} />
      {trends.once.length > 0 && (
        <section className="nl-panel nl-trend-once" aria-labelledby="trend-once">
          <h2 id="trend-once">One-time differences</h2>
          <p>A single purchase is behind each of these, so they aren’t trends.</p>
          <ul>
            {trends.once.slice(0, 5).map(({ key, name, change, once }) => (
              <li key={key}>
                <Link href={purchase(once!.id)}>
                  <span><strong>{name}</strong><small>{by === "envelope" && `${once!.merchant}, `}{dayName(dateOf(ledger.months[once!.month], once!.day))}, {ledger.months[once!.month].slice(0, 4)}{change < 0 && ". It hasn’t happened again"}</small></span>
                  <strong>{exact(once!.amount)}</strong><ArrowRight size={15} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!trends.up.length && !trends.down.length && <section className="nl-panel nl-position-empty"><h2>Nothing is really moving</h2><p>Every {by} stayed about the same in an average month.</p></section>}
      <CountingRule>
        {trends.steady > 0 && `${count(trends.steady, "other " + by, `other ${by}s`)} stayed about the same. `}This month isn’t counted until it’s over.
      </CountingRule>
    </>
  );
}
