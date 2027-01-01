"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, X } from "lucide-react";
import { budgetRequest } from "@/lib/budget-request";
import { daysBetween, firstLookBack, longDate } from "@/lib/setup/schedule";
import type { SetupMilestones, SetupResult, SetupState, SetupStatus } from "@/lib/setup/types";
import { useBudget } from "./budget-context";
import { useBudgetResource } from "./use-budget-resource";
import { SkeletonLine } from "./home-skeleton";

export interface SetupProgress {
  budgetId: number; status: SetupStatus | null; step?: string | null; result?: SetupResult; milestones?: SetupMilestones; since?: string;
  done?: { spent: boolean; funded: boolean; caughtUp: boolean; lookedBack: boolean };
}
/** Long enough to reach a month-end look back, then the card retires itself. */
const FIRST_MONTH_DAYS = 45;
export function firstMonthSteps(progress: SetupProgress, today: string) {
  const { done, milestones, result, since } = progress, payday = result?.nextPayday;
  const lookBack = since && firstLookBack(since), early = !!lookBack && today < lookBack;
  return [
    { key: "tour", label: "Take the tour", detail: "Two minutes", href: "/new?tour=show", done: !!milestones?.tour },
    { key: "spent", label: "Record your first purchase", detail: "Add one, or import from your bank", href: "/new/transactions", done: !!done?.spent },
    { key: "funded", label: "Fill envelopes on payday", detail: payday ? payday > today ? `Your next payday is ${longDate(payday)}` : payday === today ? "Your payday is today" : `Your payday was ${longDate(payday)}` : "The next time you’re paid", href: "/new/payday", done: !!done?.funded },
    { key: "caught-up", label: "Catch up after your first week", detail: "Add or import what you’ve spent", href: "/new/imports", done: !!done?.caughtUp },
    { key: "monthly", label: "Look back at your first month", detail: early ? `Ready on ${longDate(lookBack)}` : "Review spending here, then adjust amounts in Envelopes", href: early ? "/new/reports" : "/new/reports?dateRange=last-month", done: !!done?.lookedBack },
  ];
}
/** Remembers that this budget shows the card, so its space is held while it loads. */
export const firstMonthKey = (budgetId?: number) => `jarback-first-month:${budgetId}`;

export function FirstMonth() {
  const { data, today, canEdit } = useBudget(), router = useRouter();
  const { data: progress, retry } = useBudgetResource<SetupProgress>(`/api/setup/progress?budgetId=${data?.identity.activeAccountId}`, ["transactions"]);
  const [hidden, setHidden] = useState(false);
  const [failed, setFailed] = useState(false);
  // Hold the space only for people who had this card last time, so it never flashes for everyone else.
  const [expected, setExpected] = useState(false);
  const key = firstMonthKey(data?.identity.activeAccountId);
  const empty = !!data && !data.accounts.length && !data.cards.length && !data.categories.some((row) => !row.is_system);
  const steps = progress?.status === "complete" || progress?.status === "guided" ? firstMonthSteps(progress, today) : [];
  const unfinished = empty && canEdit && (progress?.status === "draft" || progress?.status === "skipped" || progress?.status === "guided");
  const recent = !!progress?.since && daysBetween(progress.since.slice(0, 10), today) <= FIRST_MONTH_DAYS;
  const visible = !hidden && !!progress && (unfinished || (!empty && steps.length > 0 && recent && !progress.milestones?.dismissed && steps.some((step) => !step.done)));
  useEffect(() => { try { setExpected(localStorage.getItem(key) === "1"); } catch { /* No reserved space. */ } }, [key]);
  useEffect(() => { if (progress) try { if (visible) localStorage.setItem(key, "1"); else localStorage.removeItem(key); } catch { /* Storage is off. */ } }, [progress, visible, key]);
  useEffect(() => { window.addEventListener("setup-progress", retry); return () => window.removeEventListener("setup-progress", retry); });
  useEffect(() => {
    // Someone brand new who lands here first is sent to setup once. Anyone who left setup stays put.
    if (!empty || !canEdit || !progress || progress.status !== null) return;
    let active = true;
    budgetRequest<SetupState>("/api/setup").then((state) => { if (active && state.empty && state.canEdit && state.status === null) router.replace("/new/setup"); }).catch(() => { /* Home still works. */ });
    return () => { active = false; };
  }, [empty, canEdit, progress, router]);

  if (!progress) return expected ? (
    <section className="nl-panel nl-first-month" role="status" aria-label="Loading your first-month steps"><SkeletonLine width={150} height={18} /><div className="nl-first-steps">{[0, 1, 2, 3, 4].map((row) => <span key={row} className="nl-skeleton-copy"><SkeletonLine width="70%" /><SkeletonLine width="85%" height={10} /></span>)}</div></section>
  ) : null;
  if (!visible) return null;
  if (unfinished) return (
    <section className="nl-panel nl-first-month" aria-labelledby="finish-setup-title" data-tour="first-month">
      <h2 id="finish-setup-title">{progress.status === "draft" ? "Your setup is saved" : "Set up this budget"}</h2>
      <p>{progress.status === "draft" ? "Pick up right where you left off." : "Answer a few questions and we’ll build it for you, or build it yourself with step-by-step help."}</p>
      <div className="nl-first-actions"><Link className="nl-primary" href="/new/setup">{progress.status === "draft" ? "Finish setup" : "Set it up for me"} <ArrowRight size={16} aria-hidden /></Link><Link className="nl-secondary" href="/new?tour=build">Show me how to do it</Link></div>
    </section>
  );
  const complete = steps.filter((step) => step.done).length, next = steps.find((step) => !step.done);
  async function dismiss() {
    setHidden(true); setFailed(false);
    try { await budgetRequest("/api/setup", { budgetId: progress!.budgetId, milestones: { dismissed: true } }, "PUT"); }
    catch { setHidden(false); setFailed(true); }
  }
  return (
    <section className="nl-panel nl-first-month" aria-labelledby="first-month-title" data-tour="first-month">
      <div className="nl-section-title"><h2 id="first-month-title">Your first month <span className="nl-tag">{complete} of {steps.length}</span></h2>{canEdit && <button type="button" className="nl-icon-button" aria-label="Hide first-month steps" onClick={() => void dismiss()}><X size={17} aria-hidden /></button>}</div>
      {failed && <p className="nl-error" role="alert">That couldn’t be hidden. Try again.</p>}
      <ol className="nl-first-steps">
        {steps.map((step, index) => (
          <li key={step.key} data-done={step.done || undefined} data-next={step === next || undefined}>
            <span className="nl-first-mark" aria-hidden="true">{step.done ? <Check size={14} /> : index + 1}</span>
            <span>{step.done ? <strong>{step.label}<span className="sr-only">, done</span></strong> : <Link href={step.href} scroll={false}>{step.label}</Link>}<small>{step.done ? "Done" : step.detail}</small></span>
          </li>
        ))}
      </ol>
    </section>
  );
}
