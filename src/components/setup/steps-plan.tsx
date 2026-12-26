"use client";
import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";
import { budgetRequest } from "@/lib/budget-request";
import { cents } from "@/lib/new-look";
import { CHANGE_LIMIT, applyChanges, removePlanLine, setPlanAmount, type PlanProposal } from "@/lib/setup/ai";
import { amountText, applyTrims, dollars, parseAmount, proposeTrims } from "@/lib/setup/plan";
import { buildFunding } from "@/lib/setup/funding";
import { longDate, shortDate } from "@/lib/setup/schedule";
import type { FirstFunding, PlanEnvelope, PlanGroup, SetupAnswers, SetupPlan, SetupResult } from "@/lib/setup/types";
import { Money, Note, OriginTag, RemoveRow, StepHead, requestMessage } from "./controls";
import { FinishHistory } from "./finish-history";
import type { StepProps } from "./setup-flow";
import type { MoveWork } from "./steps-move";
import styles from "./setup.module.css";

const groups: { key: PlanGroup; title: string }[] = [
  { key: "bills", title: "Monthly bills" }, { key: "everyday", title: "Day to day" }, { key: "yearly", title: "Once in a while" },
  { key: "debt", title: "Paying off debt" }, { key: "savings", title: "Savings and surprises" },
];

/** Amounts save when the field is left, so the plan does not jump on every keystroke. */
function LineAmount({ row, value, onSave, label }: { row: string; value: number; onSave: (value: string) => void; label: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? amountText(value), invalid = parseAmount(shown) === null || (parseAmount(shown) ?? 0) < 0;
  return <Money key={row} label={label} value={shown} invalid={invalid} onChange={setText} onBlur={() => { if (text !== null && !invalid && parseAmount(text) !== value) onSave(String(parseAmount(text))); setText(null); }} />;
}

export function PlanStep({ answers, replace, plan, state, today }: StepProps) {
  const [request, setRequest] = useState("");
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<{ value: PlanProposal; basis: SetupPlan } | null>(null);
  const short = plan.left < 0 ? proposeTrims(answers, plan, today) : null;
  const over = plan.left < 0, extra = cents(plan.left) > 0;
  const typed = plan.envelopes.filter((row) => row.group === "everyday" && row.origin !== "guess").sort((a, b) => b.monthly - a.monthly)[0];
  const guesses = plan.envelopes.filter((row) => row.group !== "savings" && row.origin === "guess").length;

  async function ask() {
    if (thinking || request.trim().length < 3) return;
    setThinking(true); setError(null); setProposal(null);
    try {
      const value = await budgetRequest<PlanProposal>("/api/setup/adjust", { budgetId: state.budgetId, today, request, answers: { ...answers, story: "" } });
      setProposal({ value, basis: plan });
      if (!value.changes.length && !value.reply) setError("That didn’t match anything in this plan. Try naming the envelope and the amount.");
    } catch (problem) { setError(requestMessage(problem, "That change could not be worked out. Try again.")); } finally { setThinking(false); }
  }
  return (
    <>
      <StepHead title="Here’s" accent="your plan" lead={over
        ? "Right now your plan costs more than you bring in. That’s common, and it’s better to see it here than at the end of the month."
        : "Every dollar you bring in has a job. Change any amount you like; we’ll keep the math straight."} />
      <div className={styles.totals} role="status" aria-label="Plan totals">
        <div><span>Comes in</span><b>{dollars(plan.income)}</b></div>
        <div><span>Has a job</span><b>{dollars(plan.planned)}</b></div>
        <div data-bad={over || undefined} data-good={!over && !extra ? true : undefined}><span>{over ? "Over by" : "Left over"}</span><b>{dollars(Math.abs(plan.left))}</b></div>
      </div>
      {over && short && (
        <Note tone="warn" title={short.trims.length && !short.short ? "We can make this fit" : short.trims.length ? "We can get you closer" : `You’re still ${dollars(-plan.left)} over`}>
          {short.trims.length > 0 && <>
            {short.short ? `Lowering our guesses gets you to ${dollars(short.short)} over. ` : "Lowering some of our guesses would cover it. "}We won’t touch amounts you typed.
            <ul>{short.trims.map((trim) => <li key={trim.id}>{trim.name}: {dollars(trim.from)} → {dollars(trim.to)} a month</li>)}</ul>
            <button type="button" className={`${styles.primary} ${styles.small}`} onClick={() => replace(applyTrims(answers, short.trims))}>Lower these amounts</button></>}
          {!short.trims.length && <>The rest has to come from something you told us about{typed ? <>. Your biggest flexible one is {typed.name}, at {dollars(typed.monthly)}</> : ""}. You can also look for a bill to lower, pause or cancel. It’s fine to finish setup now: your envelopes will show what’s short, so nothing surprises you.</>}
        </Note>
      )}
      {extra && (
        <Note title={`${dollars(plan.left)} doesn’t have a job yet`}>
          Money without a job tends to disappear.
          <div><button type="button" className={`${styles.secondary} ${styles.small}`} onClick={() => { const row = plan.envelopes.find((entry) => entry.key === "save:emergency"); replace({ ...answers, savings: { ...answers.savings, emergency: String(Math.round(((row?.monthly ?? 0) + plan.left) * 100) / 100) } }); }}>Put it in my emergency fund</button></div>
        </Note>
      )}
      {!over && guesses > 0 && <p className={styles.fine}>{guesses} of these {guesses === 1 ? "is a guess" : "are guesses"}. They only need to be close. You’ll adjust them after you’ve seen a real month.</p>}
      {state.ai && (
        <section className={`${styles.boostCard} ${styles.changes}`} aria-label="Change your plan in words">
          <h2><Sparkles size={19} aria-hidden />Want to change something?</h2>
          <form onSubmit={(event) => { event.preventDefault(); void ask(); }}>
            <label className="sr-only" htmlFor="setup-change">What would you like to change?</label>
            <input id="setup-change" value={request} maxLength={CHANGE_LIMIT} placeholder="Make groceries 500 and add a dog envelope for 60" onChange={(event) => setRequest(event.target.value)} />
            <button type="submit" className={`${styles.secondary} ${styles.small}`} disabled={thinking || request.trim().length < 3} aria-busy={thinking}>{thinking ? "Thinking…" : "Suggest it"}</button>
          </form>
          {error && <Note tone="warn">{error}</Note>}
          {proposal && (proposal.value.changes.length ? (
            <Note title="Is this what you meant?">
              <ul>{proposal.value.lines.map((line) => <li key={line}>{line}</li>)}</ul>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button type="button" className={`${styles.primary} ${styles.small}`} onClick={() => { replace(applyChanges(answers, proposal.value.changes, proposal.basis)); setProposal(null); setRequest(""); }}>Yes, change it</button>
                <button type="button" className={`${styles.secondary} ${styles.small}`} onClick={() => setProposal(null)}>No, leave it</button></div>
            </Note>
          ) : proposal.value.reply && <Note>{proposal.value.reply}</Note>)}
          <p className={styles.fine}>Your request and envelope amounts go to Google’s Gemini AI. Nothing changes until you say yes.</p>
        </section>
      )}
      {groups.map(({ key, title }) => {
        const rows = plan.envelopes.filter((row) => row.group === key);
        if (!rows.length) return null;
        return (
          <section key={key} className={styles.group} aria-label={title}>
            <header><h2>{title}</h2><span>{dollars(rows.reduce((total, row) => total + cents(row.monthly), 0) / 100)} a month</span></header>
            <ul>{rows.map((row) => <PlanLine key={row.key} row={row} answers={answers} plan={plan} replace={replace} />)}</ul>
          </section>
        );
      })}
    </>
  );
}
function PlanLine({ row, answers, plan, replace }: { row: PlanEnvelope; answers: SetupAnswers; plan: SetupPlan; replace: (answers: SetupAnswers) => void }) {
  const fixed = row.key.startsWith("acct:");
  return (
    <li className={styles.line}>
      <span><strong>{row.name}</strong><small>{row.detail}</small>{row.group !== "savings" && <OriginTag origin={row.origin === "guess" ? "guess" : undefined} />}</span>
      {fixed ? <small>Already saved</small> : <LineAmount row={row.key} value={row.monthly} label={`${row.name} each month`} onSave={(value) => replace(setPlanAmount(answers, row.key, value, plan))} />}
      {row.group === "debt" || row.opening > 0 ? <span /> : <RemoveRow name={row.name} onClick={() => replace(removePlanLine(answers, row.key))} />}
    </li>
  );
}

export function FundStep({ answers, replace, plan, funding, today }: StepProps & { funding: FirstFunding }) {
  const [showLater, setShowLater] = useState(false), [before, setBefore] = useState<Record<string, string> | null>(null);
  const set = (key: string, value: string) => replace({ ...answers, funding: { ...answers.funding, [key]: value } });
  const rows = plan.envelopes.filter((row) => !row.key.startsWith("acct:"));
  const now = rows.filter((row) => (funding.amounts[row.key] ?? 0) > 0 || answers.funding[row.key] !== undefined), later = rows.filter((row) => !now.includes(row));
  const tooMuch = funding.left < 0 && funding.total > 0, payday = plan.nextPayday;
  const moved = Object.keys(answers.held ?? {}).length > 0;
  const saved = plan.envelopes.reduce((total, row) => total + cents(row.opening), 0) / 100;
  // Unassigned money stays unassigned until they say otherwise, but one tap covers what's running low.
  const filled = moved && funding.left > 0 ? buildFunding(answers, plan, today, { fill: true }) : null, extra = filled ? (cents(filled.total) - cents(funding.total)) / 100 : 0;
  const fill = () => {
    setBefore(answers.funding);
    replace({ ...answers, funding: { ...answers.funding, ...Object.fromEntries(Object.entries(filled!.amounts).filter(([key, amount]) => cents(amount) !== cents(funding.amounts[key] ?? 0)).map(([key, amount]) => [key, amountText(amount)])) } });
  };
  const line = (row: PlanEnvelope) => {
    const amount = funding.amounts[row.key] ?? 0, need = row.minimum ?? row.monthly;
    return (
      <li key={row.key} className={styles.line} data-fund>
        <span><strong>{row.name}</strong><small>{row.dueDate && row.group !== "yearly" ? `Due ${shortDate(row.dueDate)} · ` : ""}{row.held && amount > 0 && (row.group === "yearly" || row.group === "savings") ? `${dollars(amount)} saved so far` : cents(amount) >= cents(row.monthly) ? "Fully covered" : amount > 0 && cents(amount) >= cents(need) ? "Payment covered" : amount > 0 ? `${dollars(amount)} of ${dollars(row.monthly)}` : `Needs ${dollars(row.monthly)}`}</small></span>
        <LineAmount row={row.key} value={amount} label={`Put in ${row.name} today`} onSave={(value) => set(row.key, value)} />
      </li>
    );
  };
  return (
    <>
      <StepHead title="Put today’s money" accent="to work" lead={funding.available > 0 && moved
        ? <>You have {dollars(funding.available)} to use. We put it back in the envelopes it was in before.</>
        : funding.available > 0
        ? <>You have {dollars(funding.available)} to use. Food and gas come first, then the bills due soonest{payday ? <>, to get you to payday on {longDate(payday)}</> : ""}.</>
        : "You don’t have spendable money to assign today, so your envelopes will start empty. Your first job is to fill them on payday."} />
      <div className={styles.totals} role="status" aria-label="Funding totals">
        <div><span>To use today</span><b>{dollars(funding.available)}</b></div>
        <div><span>In envelopes</span><b>{dollars(funding.total)}</b></div>
        <div data-bad={tooMuch || undefined} data-good={funding.left === 0 && funding.total > 0 ? true : undefined}><span>{tooMuch ? "Too much by" : "Not assigned"}</span><b>{dollars(Math.abs(funding.left))}</b></div>
      </div>
      {tooMuch && <Note tone="warn" title="That’s more than you have">Lower a few amounts by {dollars(-funding.left)} in all. Envelopes can only hold money that’s really there.</Note>}
      {funding.uncovered.length > 0 && !tooMuch && (
        <Note tone="warn" title={`Heads up: ${funding.uncovered.length === 1 ? "a bill is" : "some bills are"} due before your next payday`}>
          Today’s money doesn’t cover {funding.uncovered.length === 1 ? "all of it" : "them all"}.
          <ul>{funding.uncovered.map((row) => <li key={row.key}>{row.name}, due {longDate(row.dueDate)}: {dollars(row.short)} short</li>)}</ul>
          Calling before the due date to ask for a few extra days often works.
        </Note>
      )}
      {funding.left > 0 && <Note>{dollars(funding.left)} will wait in <strong style={{ display: "inline" }}>Available to save</strong>. That’s money you have but haven’t given a job. You can assign it any time.
        {extra > 0 && <div className={styles.confirm}><button type="button" className={`${styles.secondary} ${styles.small}`} onClick={fill}>Use {dollars(extra)} to fill what’s short</button></div>}</Note>}
      {before && <p className={styles.fine}>We filled what was short from your unassigned money. <button type="button" className={styles.inlineButton} onClick={() => { replace({ ...answers, funding: before }); setBefore(null); }}>Undo</button></p>}
      {funding.available < 0 && <Note tone="warn">Your cards and accounts are {dollars(-funding.available)} behind, so the first {dollars(-funding.available)} you’re paid goes to catching up.</Note>}
      {now.length > 0 && <section className={styles.group} aria-label="Going into envelopes today"><header><h2>Going in today</h2><span>{dollars(funding.total)}</span></header><ul>{now.map(line)}</ul></section>}
      {saved > 0 && <p className={styles.fine}>The {dollars(saved)} you’ve already saved starts in its own {plan.envelopes.filter((row) => row.opening > 0).length === 1 ? "envelope" : "envelopes"} too.</p>}
      {later.length > 0 && (
        <section className={styles.group} aria-label={moved ? "Starting empty" : "Waiting for payday"}>
          <header><h2>{moved ? "Starting empty" : "Waiting for payday"}</h2><button type="button" className={styles.quiet} aria-expanded={showLater} onClick={() => setShowLater(!showLater)}>{showLater ? "Hide" : `Show ${later.length}`}</button></header>
          {showLater && <ul>{later.map(line)}</ul>}
        </section>
      )}
    </>
  );
}

export function DoneStep({ result, budgetId, work }: { result: SetupResult; budgetId: number; work: MoveWork | null }) {
  const payday = result.nextPayday;
  return (
    <div className={styles.done}>
      <Image className={styles.doneArt} src="/marketing/letter.webp" alt="" width={540} height={540} priority />
      <StepHead title="Your budget is" accent="ready" lead="You did the hard part. The rest is a few minutes a week." />
      <div className={styles.counts}>
        <div><b>{result.envelopes ?? 0}</b><span>envelopes</span></div>
        <div><b>{dollars(result.funded ?? 0)}</b><span>put to work</span></div>
        <div><b>{(result.accounts ?? 0) + (result.cards ?? 0)}</b><span>accounts and cards</span></div>
      </div>
      {result.move && <FinishHistory result={result} budgetId={budgetId} work={work} />}
      <section className={styles.next}>
        <h2>What happens from here</h2>
        <ol>
          <li><div>Record what you spend, or import it from your bank<small>Each purchase comes out of one envelope.</small></div></li>
          <li><div>{payday ? `On ${longDate(payday)}, split your ${result.nextPayAmount ? dollars(result.nextPayAmount) : "paycheck"}` : "When you’re paid, split it into envelopes"}<small>Fill what’s due next, then the rest.</small></div></li>
          <li><div>Check in once a week<small>Five minutes to compare your envelopes with real life.</small></div></li>
        </ol>
      </section>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "center" }}>
        <Link className={styles.primary} href="/new?tour=show">Show me around<ArrowRight size={18} aria-hidden /></Link>
        <Link className={styles.secondary} href="/new">Go to my budget</Link>
      </div>
    </div>
  );
}
