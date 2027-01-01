"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight, CalendarClock, Equal } from "lucide-react";
import type { SpendingLedger } from "@/lib/spending-history/ledger";
import type { PaceEnvelope, SpendingPace } from "@/lib/spending-history/pace";
import { useBudget } from "../budget-context";
import { SkeletonLine } from "../home-skeleton";
import { about, count, dateOf, dayName, exact, monthActivity } from "./format";
import { ReportLink } from "./navigation";

const PaceChart = dynamic(() => import("./pace-chart"), { ssr: false, loading: () => <SkeletonLine width="100%" height="100%" /> });
export type ReadyPace = Extract<SpendingPace, { status: "ready" }>;

const icons = { faster: ArrowUpRight, slower: ArrowDownRight, usual: Equal, early: CalendarClock };

/** The answer, next to this month's total. */
export function PaceVerdict({ pace, ledger }: { pace: ReadyPace; ledger: SpendingLedger }) {
  const month = ledger.months[ledger.months.length - 1], through = dayName(dateOf(month, pace.day));
  const { verdict, now, usual, compared, reached, finish } = pace, Icon = icons[verdict];
  const headline = {
    faster: `${about(now - usual)} ahead of your usual pace`,
    slower: `${about(usual - now)} less than usual by now`,
    usual: "About your usual pace",
    early: "Too early in the month to tell",
  }[verdict];
  return (
    <div className="nl-review-comparison">
      <span className="nl-report-direction"><Icon size={23} aria-hidden="true" /><strong>{headline}</strong></span>
      <p>
        {verdict === "early" && "One bill landing a day early can swing the first few days. "}
        You’ve usually spent about {about(usual)} by {through}.
        {verdict === "faster" && (reached ? ` ${reached} of your last ${count(compared.length, "month")} had reached this much by then.` : ` None of your last ${count(compared.length, "month")} had reached this much by then.`)}
      </p>
      {pace.behind && (
        <p className="nl-report-qualification">
          Your newest transaction is from {through}, so this compares only the days up to then. <Link href="/new/imports">Import newer ones</Link>
        </p>
      )}
      <p className="nl-report-qualification">
        {finish.low === finish.high
          ? `If the rest of the month goes like your last ${compared.length}, it will end around ${about(finish.middle)}.`
          : `If the rest of the month goes like one of your last ${compared.length}, it will end between ${about(finish.low)} and ${about(finish.high)}.`}{" "}
        A usual month is {about(pace.usualMonth)}.
      </p>
    </div>
  );
}

/** How the month got here, and which envelopes moved it. */
export function PaceDetails({ pace, ledger, whole }: { pace: ReadyPace; ledger: SpendingLedger; whole: boolean }) {
  const { canEdit } = useBudget();
  const month = ledger.months[ledger.months.length - 1], through = dayName(dateOf(month, pace.day));
  const lists = whole && (pace.ahead.length > 0 || pace.waiting.length > 0);
  const name = (envelope: PaceEnvelope) =>
    envelope.id === null ? <Link href={monthActivity(month, { type: "expense" })}>{envelope.name}</Link> : <ReportLink to={{ view: "envelope", categoryId: String(envelope.id) }}>{envelope.name}</ReportLink>;
  return (
    <section className={`nl-panel nl-pace${lists ? "" : " nl-pace-alone"}`} aria-labelledby="pace-title">
      <div>
        <h2 id="pace-title">How this month is adding up</h2>
        <div className="nl-pace-chart" role="img" aria-label={`Spending through ${through} is ${about(pace.now)}. By then it has usually been ${about(pace.usual)}, and between ${about(pace.low)} and ${about(pace.high)}.`}>
          <PaceChart pace={pace} month={month} />
        </div>
        <ul className="nl-bars-legend">
          <li><i data-tone="now" aria-hidden="true" />This month</li>
          <li><i data-tone="usual" aria-hidden="true" />Usual, the middle of your last {pace.compared.length} months</li>
          <li><i data-tone="range" aria-hidden="true" />Lowest to highest of those months</li>
        </ul>
      </div>
      {lists && (
        <div className="nl-pace-lists">
          {pace.ahead.length > 0 && (
            <section aria-labelledby="pace-ahead">
              <h3 id="pace-ahead">Ahead of usual</h3>
              <ul>
                {pace.ahead.map((envelope) => (
                  <li key={envelope.id ?? "none"}>
                    <div>{name(envelope)}<strong>{about(envelope.now - envelope.usual)} more</strong></div>
                    <small>{about(envelope.now)} so far, usually {about(envelope.usual)} by now</small>
                    {envelope.balance !== null && envelope.balance < 0 && !envelope.archived && (
                      <small className="nl-negative">
                        Overdrawn by {exact(-envelope.balance)}.{" "}
                        {canEdit && <Link href={`/new/budget?envelope=${envelope.id}&tab=transfer`}>Cover it</Link>}
                      </small>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {pace.waiting.length > 0 && (
            <section aria-labelledby="pace-waiting">
              <h3 id="pace-waiting">Usually here by now</h3>
              <ul>
                {pace.waiting.map((envelope) => (
                  <li key={envelope.id ?? "none"}>
                    <div>{name(envelope)}<strong>{about(envelope.usual)}</strong></div>
                    <small>{about(envelope.now)} so far. It may be late, or not imported yet.</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      <p className="nl-footnote">
        Each day is compared with the same day of your last {pace.compared.length} complete months. Spending is purchases minus refunds.
      </p>
    </section>
  );
}

/** Why there's no pace yet, under the plain comparison. */
export function PaceWaiting({ pace }: { pace: Exclude<SpendingPace, ReadyPace> }) {
  if (pace.status === "quiet")
    return <p className="nl-report-qualification">Nothing is recorded this month yet, so there’s no pace to compare. <Link href="/new/imports">Import transactions <ArrowRight size={13} aria-hidden="true" /></Link></p>;
  return <p className="nl-report-qualification">After three complete months, this will compare with your usual pace. You have {pace.months || "none"} so far.</p>;
}
