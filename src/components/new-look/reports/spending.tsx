"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Mail, Store } from "lucide-react";
import { DateRangeFilter } from "@/components/ui/date-range-filter";
import { Switch } from "@/components/ui/switch";
import type { BudgetReview, ReportEnvelope, ReviewPeriod } from "@/lib/budget-review";
import { parseLocalDate } from "@/lib/date-utils";
import { cents, localDate, money } from "@/lib/new-look";
import { monthEnd } from "@/lib/spending-history/ledger";
import { spendingPace } from "@/lib/spending-history/pace";
import { reviewDatePreset } from "@/lib/transaction-review";
import { freshFetch as fetch } from "@/lib/view-freshness";
import { useBudget } from "../budget-context";
import { NativeSelect } from "../native-select";
import { PageSkeleton } from "../page-skeleton";
import { SkeletonRegion } from "../skeleton-sections";
import { useResourceVersion } from "../use-resource-version";
import { about, activity, count, fullDay } from "./format";
import { useSpendingHistory } from "./history";
import { changeReport } from "./navigation";
import { PaceDetails, PaceVerdict, PaceWaiting } from "./pace";
import { PaceSkeleton, VerdictSkeleton } from "./skeletons";

const rangeLabel = (p: ReviewPeriod) =>
  p.start && p.end ? `${fullDay(p.start)} – ${fullDay(p.end)}` : p.start ? `From ${fullDay(p.start)}` : p.end ? `Through ${fullDay(p.end)}` : "All recorded dates";
/** Spending is purchases minus refunds. */
const spent = (item: { expenses: number; refunds: number }) => (cents(item.expenses) - cents(item.refunds)) / 100;
const spentBefore = (item: { previousExpenses: number; previousRefunds: number }) => (cents(item.previousExpenses) - cents(item.previousRefunds)) / 100;
const change = (item: Parameters<typeof spent>[0] & Parameters<typeof spentBefore>[0]) => (cents(spent(item)) - cents(spentBefore(item))) / 100;
const share = (part: number, whole: number) => (whole > 0 ? Math.max(0, (part / whole) * 100) : 0);

function reportPreset(value: string) {
  const dates = reviewDatePreset(value);
  if (value === "current-month" || value === "current-year") dates.end = localDate();
  return dates;
}

export function SpendingReview({ params }: { params: URLSearchParams }) {
  const resourceVersion = useResourceVersion("transactions", "envelopes", "planning");
  const { data, today } = useBudget();
  const preset = params.get("dateRange") || (params.has("startDate") || params.has("endDate") ? "custom" : "current-month");
  const defaults = reportPreset(preset);
  const explicit = params.has("startDate") || params.has("endDate") || ["custom", "all"].includes(params.get("dateRange") ?? "");
  const start = explicit ? params.get("startDate") : defaults.start, end = explicit ? params.get("endDate") : defaults.end;
  const categoryId = params.get("categoryId") || "", includeSystem = params.get("includeSystem") === "true";
  const [report, setReport] = useState<(BudgetReview & { advanced: boolean }) | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  const [breakdown, setBreakdown] = useState("envelopes");
  const loadedKey = useRef<string | null>(null);
  useEffect(() => {
    const key = JSON.stringify([start, end, categoryId, includeSystem, data?.identity.activeAccountId]);
    const controller = new AbortController();
    setLoading(loadedKey.current !== key);
    setError("");
    if (loadedKey.current !== key) setReport(null);
    const query = new URLSearchParams();
    if (start) query.set("startDate", start);
    if (end) query.set("endDate", end);
    if (categoryId) query.set("categoryId", categoryId);
    if (includeSystem) query.set("includeSystem", "true");
    fetch(`/api/reports/budget-review?${query}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Reports could not load.");
        if (!body.totals || !Array.isArray(body.categories) || !Array.isArray(body.merchants)) throw new Error("Report data could not be read.");
        if (!controller.signal.aborted) {
          loadedKey.current = key;
          setReport(body);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message || "Reports could not load.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [start, end, categoryId, includeSystem, attempt, resourceVersion, data?.identity.activeAccountId]);

  // The month in progress is compared with a usual month. Any other dates are compared with the ones before.
  const month = today.slice(0, 7), thisMonth = start === `${month}-01` && !!end && end >= today && end <= monthEnd(month);
  const history = useSpendingHistory(thisMonth && !includeSystem ? "recent" : "none");
  const { ledger, coverage } = history;
  const pace = useMemo(() => {
    if (!ledger || !coverage || (categoryId && !ledger.envelopes.some((e) => String(e.id) === categoryId))) return null;
    return spendingPace(ledger, coverage, categoryId ? Number(categoryId) : null);
  }, [ledger, coverage, categoryId]);
  const usual = pace?.status === "ready" ? new Map(pace.envelopes.map((e) => [e.id, e.usual])) : null;
  const paceLoading = thisMonth && !includeSystem && (history.access === "checking" || (history.access === "on" && !ledger && !history.error));

  const options = (data?.categories || []).filter((c) => includeSystem || (!c.is_system && !c.is_buffer));
  const selected = data?.categories.find((c) => String(c.id) === categoryId);
  const txLink = (more: Parameters<typeof activity>[0] = {}) => activity({ start, end, envelope: categoryId || null, ...more });
  const total = report ? spent(report.totals) : 0;
  const categories = [...(report?.categories ?? [])].sort((a, b) => spent(b) - spent(a));
  const merchants = [...(report?.merchants ?? [])].sort((a, b) => spent(b) - spent(a));
  // A refund can come from a store with no purchases in these dates, so it isn't in the list above it.
  const elsewhere = report ? (cents(report.totals.refunds) - merchants.reduce((sum, m) => sum + cents(m.refunds), 0)) / 100 : 0;
  const otherIncoming = report ? (cents(report.totals.incoming) - cents(report.totals.refunds)) / 100 : 0;
  const changes = categories.filter((c) => change(c)).sort((a, b) => Math.abs(change(b)) - Math.abs(change(a))).slice(0, 3);
  const comparable = !!report?.comparison && report.totals.previousCount > 0;

  return (
    <>
      <div className="nl-report-controls">
        <DateRangeFilter
          start={parseLocalDate(start || "") || undefined}
          end={parseLocalDate(end || "") || undefined}
          preset={{
            value: preset,
            onChange: (value) => {
              const range = value === "custom" ? { start, end } : reportPreset(value);
              changeReport({ dateRange: value, startDate: range.start, endDate: range.end });
            },
          }}
          onChange={(s, e) => changeReport({ dateRange: "custom", startDate: s ? localDate(s) : null, endDate: e ? localDate(e) : null })}
        />
        <NativeSelect aria-label="Report envelope" value={categoryId} onChange={(e) => changeReport({ categoryId: e.target.value || null })}>
          <option value="">All envelopes</option>
          {options.map((c) => <option key={c.id} value={c.id}>{c.name}{c.is_archived ? " (archived)" : ""}</option>)}
        </NativeSelect>
        <label className="nl-report-system">
          <Switch
            checked={includeSystem}
            onCheckedChange={(value) => changeReport({ includeSystem: value ? "true" : null, ...(!value && (selected?.is_system || selected?.is_buffer) ? { categoryId: null } : {}) })}
          />
          <span>Include system categories</span>
        </label>
      </div>
      {loading ? (
        <PageSkeleton heading={false} view={thisMonth ? "reports" : "past-report"} />
      ) : error && !report ? (
        <div className="nl-panel" role="alert">
          <h2>Your report could not load</h2>
          <p>{error}</p>
          <button className="nl-secondary" onClick={() => setAttempt((v) => v + 1)}>Retry report</button>
        </div>
      ) : report && (
        <>
          {error && <p className="nl-notice" role="status">These numbers couldn’t be refreshed, so they may be a little old. <button className="nl-report-link" onClick={() => setAttempt((v) => v + 1)}>Try again</button></p>}
          <section className="nl-review-hero">
            <div>
              <p className="nl-eyebrow">{selected ? `${selected.name} · ` : ""}{thisMonth ? "Spent so far this month" : "Spent"}</p>
              <strong className="nl-position-total">{money(total)}</strong>
              <p>{rangeLabel(report.period)}</p>
              <Link href={txLink()}>Review this period’s transactions <ArrowRight size={15} aria-hidden="true" /></Link>
            </div>
            {paceLoading ? (
              <SkeletonRegion label="Loading your usual pace"><VerdictSkeleton /></SkeletonRegion>
            ) : pace?.status === "ready" && ledger ? (
              <PaceVerdict pace={pace} ledger={ledger} />
            ) : (
              <div className="nl-review-comparison">
                {comparable ? (
                  <>
                    <span className="nl-report-direction">
                      {change(report.totals) > 0 ? <ArrowUpRight size={23} aria-hidden="true" /> : <ArrowDownRight size={23} aria-hidden="true" />}
                      <strong>{change(report.totals) ? `${money(Math.abs(change(report.totals)))} ${change(report.totals) > 0 ? "more" : "less"}` : "No change"}</strong>
                    </span>
                    <p>Compared with {money(spentBefore(report.totals))} spent</p>
                    <small>{rangeLabel(report.comparison!)}</small>
                  </>
                ) : (
                  <>
                    <h2>{report.comparison ? "A starting point for your next review" : "Your spending, in one place"}</h2>
                    <p>{report.comparison ? "There are no transactions in the dates before these to compare with. Import that history to see what changed." : "Explore the envelopes and merchants below. Keep your imports current for a useful picture."}</p>
                  </>
                )}
                {history.error && thisMonth && !includeSystem && history.access === "on" ? (
                  <p className="nl-report-qualification" role="alert">Your usual pace couldn’t load. <button className="nl-report-link" onClick={history.retry}>Try again</button></p>
                ) : pace && pace.status !== "ready" ? (
                  <PaceWaiting pace={pace} />
                ) : (
                  <p className="nl-report-qualification">Based on imported and manually entered transactions. Missing imports can change this picture.</p>
                )}
              </div>
            )}
          </section>
          {paceLoading ? (
            <SkeletonRegion label="Loading this month’s chart"><PaceSkeleton /></SkeletonRegion>
          ) : pace?.status === "ready" && ledger && <PaceDetails pace={pace} ledger={ledger} whole={!categoryId} />}
          <div className="nl-review-context">
            <span><strong>{report.totals.count}</strong> transactions in this view</span>
            {report.totals.refunds > 0 && <Link href={txLink({ type: "income" })}><strong>{money(report.totals.refunds)}</strong> in refunds <small>Already taken off the total</small></Link>}
            {otherIncoming > 0 && <Link href={txLink({ type: "income" })}><strong>{money(otherIncoming)}</strong> other money in <small>Not counted as spending</small></Link>}
            <span>Latest transaction <strong>{report.latestTransactionDate ? fullDay(report.latestTransactionDate) : "None in this period"}</strong></span>
          </div>
          {comparable && changes.length > 0 && !paceLoading && pace?.status !== "ready" && (
            <section className="nl-report-changes">
              <div className="nl-section-title"><h2>What changed?</h2><span className="nl-muted">Largest differences from the comparison period</span></div>
              <div className="nl-change-grid">
                {changes.map((c) => (
                  <Link key={c.id ?? "none"} href={txLink(c.id ? { envelope: c.id } : { type: "expense" })} className="nl-change-item">
                    <span>{c.name}</span>
                    <strong>{money(Math.abs(change(c)))} {change(c) > 0 ? "more" : "less"}</strong>
                    <small>{money(spentBefore(c))} → {money(spent(c))} <ArrowRight size={14} aria-hidden="true" /></small>
                  </Link>
                ))}
              </div>
            </section>
          )}
          {report.totals.unassigned > 0 && (
            <div className="nl-notice">
              <strong>{money(report.totals.unassigned)} of spending has no envelope.</strong> Assign it before deciding which budgets need adjusting.{" "}
              <Link href={txLink({ type: "expense" })}>Review this period’s transactions →</Link>
            </div>
          )}
          <section className="nl-panel nl-report-breakdown">
            <div className="nl-section-title">
              <h2>Where did the money go?</h2>
              <div className="nl-segmented" role="group" aria-label="Spending breakdown">
                <button aria-pressed={breakdown === "envelopes"} onClick={() => setBreakdown("envelopes")}><Mail size={15} aria-hidden="true" />Envelopes</button>
                <button aria-pressed={breakdown === "merchants"} onClick={() => setBreakdown("merchants")}><Store size={15} aria-hidden="true" />Merchants</button>
              </div>
            </div>
            {breakdown === "envelopes" ? (
              <>
                <div className="nl-report-table-head"><span>Envelope</span><span>Spending in this period</span><span>Money left today</span><span /></div>
                {categories.map((c) => <EnvelopeReportRow key={c.id ?? "none"} envelope={c} total={total} href={txLink(c.id ? { envelope: c.id } : {})} before={usual ? `Usually ${about(usual.get(c.id) ?? 0)} by now` : comparable && `${money(spentBefore(c))} in comparison period`} />)}
                <p className="nl-footnote">
                  Spending is purchases minus refunds. Money left is the envelope’s current balance, including funding, carryover, transfers, and adjustments.
                </p>
              </>
            ) : (
              <div className="nl-merchant-report">
                {merchants.map((m, i) => (
                  <Link key={`${m.groupId}:${m.name}`} href={txLink({ merchant: m })}>
                    <span className="nl-merchant-number">{i + 1}</span>
                    <span>
                      <strong>{m.name}</strong>
                      <small>{count(m.count, "purchase")} · {share(spent(m), total).toFixed(1)}% of spending{m.refunds > 0 && ` · ${money(m.refunds)} refunded`}</small>
                    </span>
                    <div className="nl-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, share(spent(m), total))}%` }} /></div>
                    <strong>{money(spent(m))}</strong>
                    <ArrowRight size={15} aria-hidden="true" />
                  </Link>
                ))}
                {elsewhere > 0 && <p className="nl-footnote">{money(elsewhere)} more came back from merchants with no purchases in these dates. It’s taken off the total.</p>}
              </div>
            )}
            {!report.totals.count && (
              <div className="nl-position-empty">
                <h3>No recorded transactions for this view</h3>
                <p>Try different dates or import your bank and card activity.</p>
                <Link className="nl-primary" href="/new/imports">Import transactions</Link>
              </div>
            )}
          </section>
          {!includeSystem && report.totals.excluded > 0 && (
            <p className="nl-footnote">{money(report.totals.excluded)} in system categories isn’t counted. A transaction split with one counts only its other parts.</p>
          )}
        </>
      )}
    </>
  );
}

function EnvelopeReportRow({ envelope: c, total, href, before }: { envelope: ReportEnvelope; total: number; href: string; before: string | false }) {
  return (
    <article className="nl-envelope-report-row">
      <div>
        {c.id && !c.system && !c.archived ? <Link href={`/new/budget/${c.id}`}>{c.name}</Link> : <strong>{c.name}</strong>}
        {c.archived && <small>Archived envelope</small>}
        {c.refunds > 0 && <small>{money(c.refunds)} refunded</small>}
        {c.incoming > c.refunds && <small>{money((cents(c.incoming) - cents(c.refunds)) / 100)} money in, not counted</small>}
      </div>
      <div>
        <strong>{money(spent(c))}</strong>
        <div className="nl-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, share(spent(c), total))}%` }} /></div>
        <small>{share(spent(c), total).toFixed(1)}% of this view’s spending</small>
        {before && <small>{before}</small>}
      </div>
      <div>
        <span className="nl-mobile-label">Money left today</span>
        <strong className={c.currentBalance !== null && c.currentBalance < 0 ? "nl-negative" : ""}>{c.currentBalance === null ? "—" : money(c.currentBalance)}</strong>
      </div>
      <Link className="nl-report-row-action" href={href} aria-label={c.id === null ? "Review transactions for this period" : `Review ${c.name} transactions`}><ArrowRight size={18} aria-hidden="true" /></Link>
    </article>
  );
}
