"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { BudgetRequestError, budgetRequest } from "@/lib/budget-request";
import { requestMessage } from "./controls";
import { INTERFACE_COOKIE, localDate } from "@/lib/new-look";
import { findGaps, seedStep } from "@/lib/setup/catalog";
import { buildFunding } from "@/lib/setup/funding";
import { readList } from "@/lib/setup/list";
import { applyMove } from "@/lib/setup/move";
import { setupProblem } from "@/lib/setup/payload";
import { buildPlan, monthlyIncome, parseAmount } from "@/lib/setup/plan";
import { emptyAnswers, type FirstFunding, type SetupAnswers, type SetupPlan, type SetupResult, type SetupState } from "@/lib/setup/types";
import { firstMonthKey } from "@/components/new-look/first-month";
import { BudgetPreview } from "./preview";
import { AboutStep, BoostStep, HomeStep, HowStep, LifeStep, StartStep, openLife } from "./steps-about";
import { AccountsStep, BillsStep, CardsStep, GapsStep, IncomeStep, ListStep, SpendingStep, YearlyStep, newAccount, newIncome } from "./steps-money";
import { BetterStep, BringStep, makeWork, type MoveWork } from "./steps-move";
import { DoneStep, FundStep, PlanStep } from "./steps-plan";
import { SetupBones, SetupShell } from "./setup-shell";
import styles from "./setup.module.css";

export interface StepProps {
  answers: SetupAnswers;
  update: (patch: Partial<SetupAnswers>) => void;
  replace: (answers: SetupAnswers) => void;
  plan: SetupPlan;
  state: SetupState;
  today: string;
}
type StepId = "start" | "about" | "how" | "boost" | "home" | "life" | "list" | "bring" | "better" | "accounts" | "cards" | "income" | "bills" | "spending" | "yearly" | "gaps" | "plan" | "fund" | "done";
const section: Record<StepId, string> = {
  start: "Getting started", about: "About you", how: "About you", boost: "About you", home: "About you", life: "About you", list: "Your categories", bring: "Your old budget", better: "Your old budget",
  accounts: "Your money", cards: "Your money", income: "Your money", bills: "Where it goes", spending: "Where it goes", yearly: "Where it goes", gaps: "Where it goes", plan: "Your plan", fund: "Your plan", done: "Done",
};
function stepsFor(answers: SetupAnswers, current: StepId, work: MoveWork | null): StepId[] {
  const gaps = current === "gaps" || answers.gapsDismissed.length || findGaps(answers).length ? ["gaps" as const] : [];
  // The files are never saved, so after a reload the review is already part of the answers.
  if (answers.path === "move") return ["start", "bring", ...(work || current === "better" ? ["better" as const] : []), "accounts", "cards", "income", ...gaps, "plan", "fund", "done"];
  if (answers.path === "quick") return ["start", "list", "accounts", "cards", "income", "plan", "fund", "done"];
  return ["start", "about", ...(answers.experience === "envelopes" ? [] : ["how" as const]), "boost", "home", "life", "accounts", "cards", "income", "bills", "spending", "yearly",
    ...gaps, "plan", "fund", "done"];
}
const filled = (value: string) => parseAmount(value) !== null;
/** What has to be fixed before leaving a step. Everything else can wait or be left blank. */
function stepProblem(step: StepId, answers: SetupAnswers, state: SetupState, today: string, funding: FirstFunding, work: MoveWork | null): string | null {
  const wrong = (rows: { name: string; amount: string }[]) => {
    const amount = rows.find((row) => row.amount.trim() && !((parseAmount(row.amount) ?? -1) >= 0));
    if (amount) return `Check the amount for ${amount.name || "the new row"}. Use numbers only, like 45 or 45.50.`;
    return rows.some((row) => !row.name.trim() && (parseAmount(row.amount) ?? 0) > 0) ? "Give each row with an amount a name." : null;
  };
  switch (step) {
    case "about": return answers.experience ? answers.focus ? null : "Pick what would help you most. You can’t choose wrong." : "Tell us if you’ve budgeted before.";
    case "home": return answers.household.adults === null ? "Tell us who the budget is for." : answers.household.home === null ? "Tell us where you live." : answers.household.car === null ? "Tell us if you have a car." : null;
    case "list": { const read = readList(answers.story, today); return read.bills.length + read.spending.length + read.yearly.length ? null : "Add at least one category with an amount."; }
    case "bring": return work || answers.move ? null : "Choose the files from your old budget first.";
    case "better": {
      const nameless = work?.rows.find((row) => row.list !== "leave" && !row.name.trim());
      return nameless ? `Give ${nameless.names[0]} a name.` : work?.rows.some((row) => row.list !== "leave" && (row.amount > 0 || row.held > 0)) ? null : "Keep at least one envelope with an amount.";
    }
    case "accounts": {
      const blank = answers.accounts.find((row) => !filled(row.balance));
      return blank ? `Add today’s balance for ${blank.name || "each account"}. Use 0 if it’s empty.` : answers.accounts.some((row) => !row.name.trim()) ? "Give each account a name." : answers.accounts.length ? null : "Add at least one account.";
    }
    case "cards": {
      if (answers.noCards) return null;
      if (!answers.cards.length) return "Tell us if you use credit cards.";
      for (const card of answers.cards) {
        const name = card.name.trim() || "this card";
        if (!card.name.trim()) return "Give each card a name.";
        if (!((parseAmount(card.owed) ?? -1) >= 0)) return `Add what you owe on ${name}. Use 0 if it’s paid off.`;
        if (!card.payoff) return `Tell us how you pay ${name}.`;
        if (card.payoff === "carry" && (parseAmount(card.owed) ?? 0) > 0 && !((parseAmount(card.payment) ?? 0) > 0)) return `Add the monthly payment for ${name}, or use our estimate.`;
      }
      return null;
    }
    case "income": return wrong(answers.income) ?? (monthlyIncome(answers.income) > 0 ? null : "Add how much you usually bring home.");
    case "bills": return wrong(answers.bills);
    case "spending": return wrong(answers.spending);
    case "yearly": return wrong(answers.yearly);
    case "gaps": return wrong([...answers.bills, ...answers.spending, ...answers.yearly]);
    case "fund": return funding.total > 0 && funding.left < 0 ? "Lower a few amounts first. Envelopes can only hold money you have." : setupProblem(answers, today, { yearlyEnvelopes: state.yearlyEnvelopes });
    default: return null;
  }
}
/** Suggestions are added as a step opens, after the answers they depend on. */
function openStep(step: StepId, answers: SetupAnswers, today: string): SetupAnswers {
  const income = monthlyIncome(answers.income);
  if (step === "life") return openLife(answers);
  if (step === "accounts" && !answers.accounts.length) return { ...answers, accounts: [newAccount("checking")] };
  if (step === "income" && !answers.income.length) return { ...answers, income: [newIncome()] };
  if (step === "bills" || step === "spending" || step === "yearly") return seedStep(answers, step, income, today);
  return answers;
}
const nextLabel: Partial<Record<StepId, string>> = { boost: "Continue", life: "Continue", how: "Makes sense", plan: "This looks right", fund: "Create my budget" };

export function SetupFlow() {
  const router = useRouter();
  const [state, setState] = useState<SetupState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<SetupAnswers>(emptyAnswers);
  const [step, setStep] = useState<StepId>("start");
  const [resumed, setResumed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [result, setResult] = useState<SetupResult | null>(null);
  const [today] = useState(() => localDate());
  const operation = useRef<string | null>(null);
  const listRead = useRef<string | null>(null);
  const [work, setWork] = useState<MoveWork | null>(null);
  /** The version of the review already in the answers, so going back and forward keeps later edits. */
  const applied = useRef<Pick<MoveWork, "rows" | "history"> | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const settled = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const next = await budgetRequest<SetupState>("/api/setup");
      if (next.answers && next.status === "draft") {
        setAnswers(next.answers);
        listRead.current = next.answers.storyRead ? next.answers.story : null;
        const saved = next.step === "better" ? "bring" : (next.step ?? "start") as StepId, steps = stepsFor(next.answers, saved, null), at = steps.includes(saved) ? saved : "start";
        setStep(at === "done" ? "fund" : at); setResumed(at !== "start" || next.answers.path !== null);
      }
      setState(next);
    } catch (error) { setLoadError(requestMessage(error, "Check your connection and try again. Your saved answers are safe.")); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // One save at a time; the newest answers always go last.
  const pending = useRef<Record<string, unknown> | null>(null), sending = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (sending.current || !pending.current) return;
    sending.current = true;
    while (pending.current) {
      const body = pending.current;
      pending.current = null; setSaving("saving");
      try { await budgetRequest("/api/setup", body, "PUT"); setSaving("saved"); }
      catch (error) {
        if (error instanceof BudgetRequestError && error.code === "BUDGET_CHANGED") { setLoadError(error.message); break; }
        pending.current ??= body; setSaving("failed"); break;
      }
    }
    sending.current = false;
  }, []);
  const save = useCallback((next: SetupAnswers, at: StepId, soon = false) => {
    if (!state || settled.current) return;
    pending.current = { budgetId: state.budgetId, status: "draft", step: at, answers: next };
    clearTimeout(timer.current);
    if (soon) void flush(); else timer.current = setTimeout(() => void flush(), 900);
  }, [state, flush]);
  useEffect(() => {
    const leave = () => { if (document.visibilityState === "hidden") void flush(); };
    const online = () => void flush();
    document.addEventListener("visibilitychange", leave); window.addEventListener("online", online);
    return () => { document.removeEventListener("visibilitychange", leave); window.removeEventListener("online", online); void flush(); };
  }, [flush]);

  const latest = useRef(answers);
  useEffect(() => { latest.current = answers; }, [answers]);
  const replace = useCallback((next: SetupAnswers) => { latest.current = next; setAnswers(next); setProblem(null); save(next, step); }, [save, step]);
  const update = useCallback((patch: Partial<SetupAnswers>) => replace({ ...latest.current, ...patch }), [replace]);

  const options = useMemo(() => ({ yearlyEnvelopes: state?.yearlyEnvelopes ?? false }), [state?.yearlyEnvelopes]);
  const plan = useMemo(() => buildPlan(answers, today, options), [answers, today, options]);
  const funding = useMemo(() => buildFunding(answers, plan, today), [answers, plan, today]);

  const go = useCallback((next: StepId, base: SetupAnswers) => {
    const opened = openStep(next, base, today);
    setAnswers(opened); setStep(next); setProblem(null);
    if (next !== "done") save(opened, next, true);
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("[data-step-title]")?.focus({ preventScroll: true }));
  }, [save, today]);

  async function leaveWith(status: "guided" | "skipped", href: string) {
    if (!state) return;
    setBusy(true); setProblem(null); settled.current = true; clearTimeout(timer.current); pending.current = null;
    try { await budgetRequest("/api/setup", { budgetId: state.budgetId, status }, "PUT"); rememberNewInterface(state.budgetId); router.push(href); }
    catch (error) { settled.current = false; setBusy(false); setProblem(requestMessage(error, "Check your connection and try again.")); }
  }
  async function create() {
    if (!state || busy) return;
    setBusy(true); setProblem(null);
    clearTimeout(timer.current); pending.current = null;
    // Kept across retries, so a lost response can never create the budget twice.
    operation.current ??= crypto.randomUUID();
    try {
      const response = await budgetRequest<{ result: SetupResult }>("/api/setup/complete", { budgetId: state.budgetId, operationId: operation.current, today, answers: { ...answers, story: "" }, expected: { planned: plan.planned, funded: funding.total } });
      settled.current = true; rememberNewInterface(state.budgetId); setResult(response.result); go("done", answers);
    } catch (error) {
      // A clear refusal means nothing was created. Anything else may have worked, so the same id is retried.
      if (error instanceof BudgetRequestError && error.status >= 400 && error.status < 500) operation.current = null;
      if (error instanceof BudgetRequestError && error.code === "NOT_EMPTY") void load();
      setProblem(requestMessage(error, "The connection dropped before we could confirm. Try again; your budget won’t be created twice."));
    } finally { setBusy(false); }
  }
  function next() {
    const issue = stepProblem(step, answers, state!, today, funding, work);
    if (issue) { setProblem(issue); return; }
    if (step === "fund") { void create(); return; }
    let base = answers;
    if (step === "list" && listRead.current !== answers.story) {
      const { bills, spending, yearly } = readList(answers.story, today);
      base = { ...answers, bills, spending, yearly, storyRead: true, seeded: ["bills", "spending", "yearly"], savings: { ...answers.savings, cushion: answers.savings.cushion } };
      listRead.current = answers.story;
    }
    if (step === "better" && work && (applied.current?.rows !== work.rows || applied.current.history !== work.history)) {
      base = applied.current?.rows === work.rows && base.move ? { ...base, move: { ...base.move, history: work.history } } : applyMove(answers, work.budget, work.rows, today, { history: work.history });
      applied.current = work;
    }
    // A question left blank is a real answer: blank rows simply do not become envelopes.
    if (step === "home" && base.household.pets === null) base = { ...base, household: { ...base.household, pets: false } };
    const steps = stepsFor(base, step, work);
    go(steps[steps.indexOf(step) + 1], base);
  }

  const steps = stepsFor(answers, step, work), at = steps.indexOf(step), props = state && { answers, update, replace, plan, state, today };
  const progress = Math.round(at / (steps.length - 1) * 100);
  const solo = step === "start" || step === "done" || step === "how" || step === "plan" || step === "fund" || step === "about" || step === "bring" || step === "better";
  const back = at > 0 && step !== "done" ? () => go(steps[at - 1], answers) : null;

  let content;
  if (loadError) content = (
    <div className={styles.step}><div className={styles.note} data-tone="warn" role="alert"><strong>Setup couldn’t be loaded</strong><div>{loadError}</div><div><button type="button" className={`${styles.primary} ${styles.small}`} onClick={() => void load()}>Try again</button></div></div></div>
  ); else if (!state || !props) content = <SetupBones />;
  else if (!result && (!state.canEdit || !state.empty || state.status === "complete")) content = (
    <div className={styles.step}>
      <header className={styles.head}><h1>{state.canEdit ? <>This budget is <em>already set up</em></> : <>You’re viewing <em>{state.budgetName}</em></>}</h1>
        <p>{state.canEdit ? "Setup only fills in an empty budget, so nothing here will be changed. To start over with a clean one, choose “Create My Own Account” from the budget menu." : "Only someone who can edit this budget can set it up."}</p></header>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}><Link className={styles.primary} href="/new">Go to my budget</Link>{state.canEdit && <Link className={styles.secondary} href="/new?tour=show">Take the tour</Link>}</div>
    </div>
  ); else content = (
    <div className={styles.step}>
      {step === "start" && <StartStep busy={busy} resumed={resumed} onRestart={() => { const clean = emptyAnswers(); listRead.current = null; applied.current = null; setWork(null); setResumed(false); go("start", clean); }}
        onQuestions={() => go("about", { ...answers, path: "questions", ...(answers.path === "quick" ? { story: "", storyRead: false } : {}) })}
        onMove={() => go("bring", { ...answers, path: "move", experience: "envelopes" })}
        onGuided={() => void leaveWith("guided", "/new?tour=build")} onSkip={() => void leaveWith("skipped", "/new")} />}
      {step === "about" && <AboutStep {...props} />}
      {step === "how" && <HowStep {...props} />}
      {step === "boost" && <BoostStep {...props} onOldBudget={(files, opened) => { const found = makeWork(files, opened, {}, today); setWork(found); applied.current = null; go("bring", { ...answers, path: "move", experience: "envelopes" }); }} />}
      {step === "home" && <HomeStep {...props} />}
      {step === "life" && <LifeStep {...props} />}
      {step === "list" && <ListStep {...props} />}
      {step === "bring" && <BringStep {...props} work={work} onWork={(next) => { setWork(next); setProblem(null); }} onPaste={() => go("list", { ...answers, path: "quick", experience: "envelopes", ...(answers.path === "quick" ? {} : { story: "", storyRead: false }) })} />}
      {step === "better" && work && <BetterStep {...props} work={work} onWork={(next) => { setWork(next); setProblem(null); }} />}
      {step === "accounts" && <AccountsStep {...props} />}
      {step === "cards" && <CardsStep {...props} />}
      {step === "income" && <IncomeStep {...props} />}
      {step === "bills" && <BillsStep {...props} />}
      {step === "spending" && <SpendingStep {...props} />}
      {step === "yearly" && <YearlyStep {...props} />}
      {step === "gaps" && <GapsStep {...props} />}
      {step === "plan" && <PlanStep {...props} />}
      {step === "fund" && <FundStep {...props} funding={funding} />}
      {step === "done" && result && <DoneStep result={result} budgetId={state.budgetId} work={work} />}
      {step === "start" && problem && <p role="alert" style={{ color: "var(--destructive)" }}>{problem}</p>}
      {step !== "start" && step !== "done" && (
        <div className={styles.actions}>
          {problem && <p role="alert">{problem}</p>}
          <button type="button" className={styles.secondary} disabled={busy} onClick={back ?? undefined}><ArrowLeft size={18} aria-hidden />Back</button>
          <button type="button" className={styles.primary} disabled={busy} aria-busy={busy} onClick={next}>{busy ? "Creating your budget…" : nextLabel[step] ?? "Continue"}{!busy && <ArrowRight size={18} aria-hidden />}</button>
          <span className={styles.saved} aria-live="polite">{saving === "failed" ? <button type="button" className={styles.quiet} onClick={() => void flush()}>Not saved. Try again</button> : saving === "saved" ? "Saved. You can finish later." : ""}</span>
        </div>
      )}
    </div>
  );

  return (
    <SetupShell innerRef={root} progress={state && !loadError && step !== "start" && step !== "done" ? { label: section[step], percent: progress, count: `Step ${at} of ${steps.length - 2}` } : null} leave={step === "done" ? null : { href: "/new", label: step === "start" ? null : "Finish later" }} solo={solo && !(step === "start" && state)}>
      {content}
      {state && !loadError && !solo && !result && <BudgetPreview answers={answers} plan={plan} />}
      {state && !loadError && step === "start" && state.empty && state.canEdit && <Image className={styles.startArt} src="/marketing/envelope.webp" alt="" width={1152} height={1152} sizes="316px" />}
    </SetupShell>
  );
}
/** Setup and its tour live in the new interface, so later visits open there too. */
function rememberNewInterface(budgetId: number) {
  document.cookie = `${INTERFACE_COOKIE}=new; path=/; max-age=31536000; samesite=lax`;
  try { localStorage.setItem(firstMonthKey(budgetId), "1"); } catch { /* Home just won't hold the space. */ }
}
