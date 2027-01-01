"use client";
import Link from "next/link";
import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { cents } from "@/lib/new-look";
import type { Coverage } from "@/lib/spending-history/coverage";
import type { SpendingLedger } from "@/lib/spending-history/ledger";
import { planCheck, yearlyEnvelopes, yearProgress, type PlanRow, type YearProgress } from "@/lib/spending-history/plan";
import { about, count, list, monthActivity, monthName, span, tidy } from "./format";
import { CountingRule, CoverageNotes, NotEnough, notCounted } from "./history";
import { MonthBars, type MonthBar } from "./month-bars";
import { changeReport, ReportLink } from "./navigation";

const ranges = [3, 6, 12] as const;

/** "4 of the last 6 months", or how many could be counted. */
export const howOften = (over: number, counted: number, range: number) =>
  over === counted ? (counted === range ? `all of the last ${range} months` : counted === 1 ? "the one month counted" : `all ${counted} months counted`) : counted === range ? `${over} of the last ${range} months` : `${over} of ${counted} months counted`;

function PlanLine({ row, range, months }: { row: PlanRow; range: number; months: string[] }) {
  const { envelope, analysis } = row, id = String(envelope.id);
  const over = row.months.flatMap((spent, i) => (spent !== null && spent > envelope.monthly ? [monthName(months[i], "short")] : []));
  return (
    <li>
      <div className="nl-plan-name">
        <ReportLink to={{ view: "envelope", categoryId: id, range: range === 3 ? null : String(range) }}>{envelope.name}</ReportLink>
        <small>{analysis.rec === "none" && analysis.reason ? `${analysis.reason}. ` : ""}{analysis.why}</small>
      </div>
      <div className="nl-plan-months" role="img" aria-label={over.length ? `Over plan in ${list(over)}` : "Not over plan in any month counted"}>
        {row.months.map((spent, i) => <i key={months[i]} data-state={spent === null ? "missing" : spent > envelope.monthly ? "over" : "within"} title={`${monthName(months[i], "short")}: ${spent === null ? "not counted" : about(spent)}`} />)}
      </div>
      <div className="nl-plan-amount">
        {analysis.delta ? (
          <><strong>{tidy(envelope.monthly)} → {tidy(cents(analysis.suggestion!))}</strong><small>{tidy(Math.abs(cents(analysis.delta)))} {analysis.delta > 0 ? "more" : "less"} a month</small></>
        ) : (
          <><strong>{tidy(envelope.monthly)}</strong><small>a month</small></>
        )}
      </div>
      {!!analysis.delta && <Link className="nl-secondary" href={`/new/budget?review=${id}&months=${range}`}>Review amount</Link>}
    </li>
  );
}

/** A yearly cost against its year, in words and a bar. */
export function YearLine({ year: { envelope, yearly, spent, left, lastYear, short }, name = true }: { year: YearProgress; name?: boolean }) {
  return (
    <div className="nl-year-line">
      <div>
        {name && <ReportLink to={{ view: "envelope", categoryId: String(envelope.id) }}>{envelope.name}</ReportLink>}
        <span><strong>{about(spent)}</strong> of {about(yearly)} spent this year</span>
      </div>
      <div className="nl-meter" data-over={spent > yearly || undefined} aria-hidden="true"><span style={{ width: `${yearly > 0 ? Math.min(100, Math.max(0, (spent / yearly) * 100)) : 0}%` }} /></div>
      <small>
        {spent > yearly
          ? `That’s ${about(spent - yearly)} over what you planned for the year.`
          : left && short
            ? `You have ${about(Math.max(0, envelope.balance))} set aside. If the rest gets spent, you’ll need about ${about(short)} more.`
            : left
              ? "What’s set aside covers the rest."
              : "The whole amount is spent."}
        {lastYear !== null && ` Last year came to ${about(lastYear)}.`}
      </small>
    </div>
  );
}

export function PlanReport({ ledger, coverage, params }: { ledger: SpendingLedger; coverage: Coverage; params: URLSearchParams }) {
  const range = ranges.find((n) => String(n) === params.get("range")) ?? 6;
  const check = useMemo(() => planCheck(ledger, coverage, range), [ledger, coverage, range]);
  const yearly = useMemo(() => yearlyEnvelopes(ledger).map((envelope) => yearProgress(ledger, coverage, envelope)).filter((y) => y.yearly || y.spent), [ledger, coverage]);
  if (!coverage.states.includes("counted"))
    return <NotEnough title="A complete month comes first">Once a whole month of spending is recorded, this shows how often you go over plan and which amounts to change.</NotEnough>;

  const months = check.months.map(({ month }) => ledger.months[month]);
  const bars = check.months.map(({ month, spent }): MonthBar => {
    if (spent === null) return { month: ledger.months[month], value: null, tone: "quiet", note: notCounted[coverage.states[month] as keyof typeof notCounted] };
    const gap = spent - check.plan;
    return { month: ledger.months[month], value: spent, tone: gap > 0 ? "over" : "quiet", note: gap > 0 ? `${about(gap)} over plan` : gap < 0 ? `${about(-gap)} under plan` : "Right at plan" };
  });
  const change = check.rows.filter((row) => row.analysis.delta), fits = check.rows.filter((row) => !row.analysis.delta);
  const effect = change.reduce((total, row) => total + cents(row.analysis.delta!), 0);
  const { unassigned, archived, planned } = check.outside;
  const outside = [unassigned > 0 && `${about(unassigned)} with no envelope`, archived > 0 && `${about(archived)} in archived envelopes`, planned > 0 && `${about(planned)} in yearly costs, reserves and goals`].filter((part) => part !== false);

  return (
    <>
      <div className="nl-report-controls">
        <div className="nl-segmented" role="group" aria-label="Months to check">
          {ranges.map((n) => <button key={n} aria-pressed={range === n} onClick={() => changeReport({ range: String(n) }, { replace: true })}>{n} months</button>)}
        </div>
      </div>
      <section className="nl-review-hero nl-report-answer">
        <div>
          <p className="nl-eyebrow">Everyday envelopes, {span(months)}</p>
          <h2 className="nl-report-headline">
            {!check.plan
              ? "Your everyday envelopes have no monthly amounts yet"
              : !check.counted
                ? "None of these months are complete"
                : check.over
                  ? `You went over plan in ${howOften(check.over, check.counted, range)}`
                  : `You stayed within plan in ${howOften(check.counted, check.counted, range)}`}
          </h2>
          {check.counted > 0 && check.plan > 0 && (
            <p>
              An average month is {about(check.average)}, and your plan is {about(check.plan)}.
              {check.over > 0 && ` The months that went over were ${about(check.averageOver)} over on average.`}
            </p>
          )}
          {outside.length > 0 && <p className="nl-report-qualification">Not part of this: {list(outside)} in an average month.</p>}
          <p className="nl-report-qualification">Every month is compared with the amounts set today, because those are the ones you can change.</p>
        </div>
        <MonthBars
          bars={bars}
          plan={check.plan}
          label="Everyday spending each month, against your plan"
          href={(month) => monthActivity(month)}
          legend={[{ tone: "over", label: "Over plan" }, { tone: "quiet", label: "Within plan" }]}
        />
      </section>
      <CoverageNotes ledger={ledger} coverage={coverage} from={ledger.months.length - 1 - range} />
      <section className="nl-panel nl-plan-list" aria-labelledby="plan-change">
        <div className="nl-section-title">
          <h2 id="plan-change">Amounts worth changing</h2>
          <Link href="/new/income">Planned income <ArrowRight size={13} aria-hidden="true" /></Link>
        </div>
        {change.length ? (
          <>
            <p>
              {effect ? `Taking every suggestion would ${effect > 0 ? "add" : "free up"} ${tidy(Math.abs(effect))} a month. ` : "Taking every suggestion would leave your total the same. "}
              Nothing changes until you save it in Envelopes.
            </p>
            <ul className="nl-bars-legend nl-plan-key">
              <li><i data-tone="over" aria-hidden="true" />Over plan</li>
              <li><i data-tone="quiet" aria-hidden="true" />Within plan</li>
              <li><i data-tone="missing" aria-hidden="true" />Not counted</li>
            </ul>
            {([["Usually runs over", "up"], ["Usually has room to spare", "down"]] as const).map(([title, rec]) => {
              const rows = change.filter((row) => row.analysis.rec === rec);
              return rows.length > 0 && (
                <section key={rec} aria-label={title}>
                  <h3>{title}</h3>
                  <ul>{rows.map((row) => <PlanLine key={row.envelope.id} row={row} range={range} months={months} />)}</ul>
                </section>
              );
            })}
          </>
        ) : (
          <p>{check.rows.length ? "No amount is clearly too high or too low for these months." : "You don’t have any everyday envelopes yet."}</p>
        )}
        {fits.length > 0 && (
          <details>
            <summary>{count(fits.length, "envelope")} with no change to suggest</summary>
            <ul>{fits.map((row) => <PlanLine key={row.envelope.id} row={row} range={range} months={months} />)}</ul>
          </details>
        )}
      </section>
      {yearly.length > 0 && (
        <section className="nl-panel nl-plan-yearly" aria-labelledby="plan-yearly">
          <h2 id="plan-yearly">Yearly costs</h2>
          <p>These aren’t spent evenly, so they’re measured against {ledger.asOf.slice(0, 4)} as a whole.</p>
          {yearly.map((year) => <YearLine key={year.envelope.id} year={year} />)}
        </section>
      )}
      <CountingRule>This month isn’t counted until it’s over.</CountingRule>
    </>
  );
}
