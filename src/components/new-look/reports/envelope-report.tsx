"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { cents } from "@/lib/new-look";
import type { Coverage } from "@/lib/spending-history/coverage";
import { envelopeRanges, envelopeReport, type EnvelopeReport as Report } from "@/lib/spending-history/envelope";
import { median, monthlySpending, type SpendingLedger } from "@/lib/spending-history/ledger";
import { NativeSelect } from "../native-select";
import { about, activity, count, dateOf, exact, fullDay, monthActivity, purchase, span, tidy } from "./format";
import { CountingRule, CoverageNotes, notCounted } from "./history";
import { MonthBars, type MonthBar } from "./month-bars";
import { changeReport, ReportLink } from "./navigation";
import { YearLine } from "./plan-check";

export function EnvelopeReport({ ledger, coverage, params }: { ledger: SpendingLedger; coverage: Coverage; params: URLSearchParams }) {
  const id = Number(params.get("categoryId")) || null, range = envelopeRanges.find((n) => String(n) === params.get("range")) ?? 12;
  const report = useMemo(() => (id ? envelopeReport(ledger, coverage, id, range) : null), [ledger, coverage, id, range]);
  const [current, archived] = [false, true].map((old) => ledger.envelopes.filter((e) => e.archived === old).sort((a, b) => a.name.localeCompare(b.name)));
  const option = ({ id: value, name }: (typeof current)[number]) => <option key={value} value={value}>{name}</option>;
  return (
    <>
      <div className="nl-report-controls">
        <NativeSelect aria-label="Envelope" value={report ? String(id) : ""} onChange={(e) => changeReport({ categoryId: e.target.value || null })}>
          <option value="">Choose an envelope</option>
          {current.map(option)}
          {archived.length > 0 && <optgroup label="Archived">{archived.map(option)}</optgroup>}
        </NativeSelect>
        {report && (
          <div className="nl-segmented" role="group" aria-label="Months to show">
            {envelopeRanges.map((n) => <button key={n} aria-pressed={range === n} onClick={() => changeReport({ range: String(n) }, { replace: true })}>{n} months</button>)}
          </div>
        )}
      </div>
      {report ? <Detail key={id} report={report} ledger={ledger} coverage={coverage} range={range} /> : <Choose ledger={ledger} coverage={coverage} missing={!!id} />}
    </>
  );
}

/** Where to start, largest first. */
function Choose({ ledger, coverage, missing }: { ledger: SpendingLedger; coverage: Coverage; missing: boolean }) {
  const counted = coverage.states.flatMap((state, i) => (state === "counted" ? [i] : [])).slice(-12);
  const rows = ledger.envelopes.map((envelope, at) => {
    const months = monthlySpending(ledger, (e) => e[3] === at), spent = counted.map((m) => months[m]);
    return { envelope, typical: median(spent), total: spent.reduce((a, b) => a + b, 0) };
  }).filter((row) => row.total > 0).sort((a, b) => b.total - a.total);
  const most = Math.max(1, ...rows.map((row) => row.total));
  return (
    <section className="nl-panel nl-envelope-choices" aria-labelledby="choose-envelope">
      <h2 id="choose-envelope">{missing ? "That envelope isn’t in this budget" : "Which envelope do you want to understand?"}</h2>
      <p>{rows.length ? `Pick one to see where its money goes, what’s typical, and what stands out. ${counted.length > 1 ? `These are your last ${counted.length} complete months, largest first.` : ""}` : "Once an envelope has some spending, you can see where its money goes here."}</p>
      <ul>
        {rows.map(({ envelope, total }) => (
          <li key={envelope.id}>
            <ReportLink to={{ view: "envelope", categoryId: String(envelope.id) }}>
              <span>{envelope.name}{envelope.archived && <span className="nl-tag">Archived</span>}</span>
              <span className="nl-meter" aria-hidden="true"><span style={{ width: `${(total / most) * 100}%` }} /></span>
              <strong>{about(total)}</strong><ArrowRight size={15} aria-hidden="true" />
            </ReportLink>
          </li>
        ))}
      </ul>
      {!rows.length && <Link className="nl-primary" href="/new/imports">Import transactions</Link>}
    </section>
  );
}

function Detail({ report, ledger, coverage, range }: { report: Report; ledger: SpendingLedger; coverage: Coverage; range: number }) {
  const { envelope, analysis, year, purchases, merchants, standouts } = report;
  const [all, setAll] = useState(false);
  const plan = analysis ? envelope.monthly : 0, period = { start: report.from, end: ledger.asOf, envelope: envelope.id };
  const fresh = merchants.filter((m) => m.fresh && m.spent > 0), known = report.months.filter((m) => m.state !== "before");
  const bars = known.map(({ month, spent, state }): MonthBar => {
    if (state !== "counted" && state !== "current") return { month: ledger.months[month], value: null, tone: "quiet", note: notCounted[state] };
    const gap = spent - plan, over = plan > 0 && gap > 0;
    const against = !plan ? "" : over ? `${about(gap)} over plan` : state === "current" ? `${about(-gap)} left in this month’s plan` : `${about(-gap)} under plan`;
    return { month: ledger.months[month], value: spent, tone: over ? "over" : state === "current" ? "current" : plan ? "quiet" : "main", note: state === "current" ? ["So far", against].filter(Boolean).join(", ") : against };
  });
  const more = { envelope: envelope.id };
  if (!purchases.count)
    return (
      <section className="nl-panel nl-position-empty">
        <h2>No spending in {envelope.name} since {fullDay(report.from)}</h2>
        <p>{range < 24 ? "Try a longer period, or pick another envelope." : "Pick another envelope to look at."}</p>
      </section>
    );
  return (
    <>
      <section className="nl-review-hero nl-report-answer">
        <div>
          <p className="nl-eyebrow">{envelope.name}{envelope.archived ? ", archived" : ""}</p>
          {report.active && (envelope.type === "annual" || report.typical <= 0) ? (
            <>
              <strong className="nl-position-total">{about(report.total)}</strong>
              <p>over {count(report.counted, "complete month")}. {report.active === 1 ? "All of it was in one month." : `It was spent in ${report.active} of them, up to ${about(report.high)} at a time.`}</p>
            </>
          ) : report.counted ? (
            <>
              <strong className="nl-position-total">{about(report.typical)}</strong>
              <p>in a typical month. That’s the middle of {count(report.counted, "complete month")}, which ran from {about(report.low)} to {about(report.high)} and averaged {about(report.average)}.</p>
            </>
          ) : (
            <><strong className="nl-position-total">{about(report.spent)}</strong><p>so far. There isn’t a complete month to compare with yet.</p></>
          )}
          {analysis && (
            <div className="nl-envelope-plan">
              {analysis.delta ? (
                <><p><strong>Try {tidy(cents(analysis.suggestion!))} a month instead of {tidy(envelope.monthly)}.</strong> {analysis.why}</p><Link className="nl-secondary" href={`/new/budget?review=${envelope.id}&months=6`}>Review amount</Link></>
              ) : (
                <p>{analysis.rec === "hold" && <strong>Your {tidy(envelope.monthly)} a month looks about right. </strong>}{analysis.why}</p>
              )}
            </div>
          )}
          {year && <YearLine year={year} name={false} />}
          {!envelope.archived && <Link href={`/new/budget/${envelope.id}`}>Open this envelope <ArrowRight size={15} aria-hidden="true" /></Link>}
        </div>
        <MonthBars
          key={range}
          bars={bars}
          plan={plan || undefined}
          label={`${envelope.name} spending each month`}
          href={(month) => monthActivity(month, more)}
          legend={plan ? [{ tone: "over", label: "Over plan" }, { tone: "quiet", label: "Within plan" }, { tone: "current", label: "This month so far" }] : [{ tone: "main", label: "Spent" }, { tone: "current", label: "This month so far" }]}
        />
      </section>
      <CoverageNotes ledger={ledger} coverage={coverage} from={report.months[0].month} />
      <div className="nl-envelope-grid">
        <section className="nl-panel" aria-labelledby="envelope-merchants">
          <div className="nl-section-title"><h2 id="envelope-merchants">Where it goes</h2><Link href={activity(period)}>All transactions <ArrowRight size={13} aria-hidden="true" /></Link></div>
          <ul className="nl-merchant-shares">
            {(all ? merchants : merchants.slice(0, 7)).map((merchant) => (
              <li key={`${merchant.groupId}:${merchant.name}`}>
                <Link href={activity({ ...period, merchant })}>
                  <span><strong>{merchant.name}</strong>{merchant.fresh && <span className="nl-tag">New</span>}<small>{merchant.count ? count(merchant.count, "purchase") : "Refund only"}{merchant.share >= 0.01 && ` · ${Math.round(merchant.share * 100)}%`}</small></span>
                  <strong>{exact(merchant.spent)}</strong>
                  <span className="nl-meter" aria-hidden="true"><span style={{ width: `${merchant.share * 100}%` }} /></span>
                </Link>
              </li>
            ))}
          </ul>
          {merchants.length > 7 && <button className="nl-report-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${merchants.length}`}</button>}
          <p className="nl-footnote">
            {exact(report.spent)} from {fullDay(report.from)} through today{report.refunds > 0 && `, after ${exact(report.refunds)} in refunds`}.
          </p>
        </section>
        <div>
          <section className="nl-panel" aria-labelledby="envelope-standouts">
            <h2 id="envelope-standouts">What stands out</h2>
            {standouts.length > 0 && (
              <>
                <p>Much larger than this envelope’s usual {exact(purchases.typical)} purchase.</p>
                <ul className="nl-standouts">
                  {standouts.map((p) => (
                    <li key={p.id}><Link href={purchase(p.id)}><span><strong>{p.merchant}</strong><small>{fullDay(dateOf(ledger.months[p.month], p.day))}</small></span><strong>{exact(p.amount)}</strong><ArrowRight size={15} aria-hidden="true" /></Link></li>
                  ))}
                </ul>
              </>
            )}
            {fresh.length > 0 && <p>New in the last three months: {fresh.slice(0, 4).map((m) => `${m.name} (${about(m.spent)})`).join(", ")}{fresh.length > 4 && ` and ${fresh.length - 4} more`}.</p>}
            {!standouts.length && !fresh.length && <p>{purchases.count < 8 ? "There aren’t enough purchases yet to tell what’s unusual." : "Nothing unusual. Every purchase is in this envelope’s normal range."}</p>}
          </section>
          <section className="nl-panel" aria-labelledby="envelope-purchases">
            <h2 id="envelope-purchases">A typical purchase</h2>
            <dl className="nl-purchase-facts">
              <div><dt>Typical</dt><dd>{exact(purchases.typical)}</dd></div>
              <div><dt>Average</dt><dd>{exact(purchases.average)}</dd></div>
              {purchases.largest && <div><dt>Largest</dt><dd><Link href={purchase(purchases.largest.id)}>{exact(purchases.largest.amount)}</Link><small>{purchases.largest.merchant}, {fullDay(dateOf(ledger.months[purchases.largest.month], purchases.largest.day))}</small></dd></div>}
              <div><dt>Purchases</dt><dd>{purchases.count.toLocaleString("en-US")}<small>{span(known.map((m) => ledger.months[m.month]))}</small></dd></div>
            </dl>
          </section>
        </div>
      </div>
      <CountingRule>
        {report.counted > 0 && "This month isn’t part of the typical month. "}
        {analysis && "The advice about your plan uses your last 6 complete months, like Plan check."}
      </CountingRule>
    </>
  );
}
