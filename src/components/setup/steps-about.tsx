"use client";
import { useRef, useState } from "react";
import { ArrowRight, Compass, FileText, ListChecks, MessageSquareText, Wand2 } from "lucide-react";
import { budgetRequest } from "@/lib/budget-request";
import { STORY_LIMIT, mergeStory, type StoryFacts } from "@/lib/setup/ai";
import { eatingOutChoices, experiences, focuses, habitChips, habitsFrom } from "@/lib/setup/catalog";
import { dollars } from "@/lib/setup/plan";
import { ordinal, shortDate } from "@/lib/setup/schedule";
import { mergeStatement, placeChoices, readStatement, statementRange, type StatementLine, type StatementReading, type UnknownPlace } from "@/lib/setup/statement";
import type { HomeKind } from "@/lib/setup/types";
import { payFrequencies } from "@/lib/income-planning";
import { Chips, Choices, Counter, Note, StepHead, requestMessage } from "./controls";
import type { StepProps } from "./setup-flow";
import styles from "./setup.module.css";

const whole = dollars;

export function StartStep({ onQuestions, onGuided, onQuick, onSkip, busy, resumed, onRestart }: { onQuestions: () => void; onGuided: () => void; onQuick: () => void; onSkip: () => void; busy: boolean; resumed: boolean; onRestart: () => void }) {
  return (
    <>
      <StepHead title="Let’s give your money" accent="a plan" lead="Most people have never made a budget, and that’s fine. Pick how you’d like to start. You can change everything later." />
      <div className={styles.paths}>
        <button type="button" className={styles.path} disabled={busy} onClick={onQuestions}>
          <span><Wand2 size={24} aria-hidden /></span>
          <span><strong>Set it up for me <em>Easiest</em></strong><small>Answer a few questions, mostly taps. We’ll build your whole budget. About 5 to 10 minutes.</small></span>
          <ArrowRight size={20} aria-hidden />
        </button>
        <button type="button" className={styles.path} disabled={busy} onClick={onGuided}>
          <span><Compass size={24} aria-hidden /></span>
          <span><strong>Show me how to do it</strong><small>Build it yourself in the app. We’ll point to each button and explain why it matters.</small></span>
          <ArrowRight size={20} aria-hidden />
        </button>
        <button type="button" className={styles.path} disabled={busy} onClick={onQuick}>
          <span><ListChecks size={24} aria-hidden /></span>
          <span><strong>I already have a budget</strong><small>Paste your list of categories and amounts, and skip the lessons.</small></span>
          <ArrowRight size={20} aria-hidden />
        </button>
      </div>
      <p className={styles.fine}>
        {resumed && <><button type="button" className={styles.quiet} onClick={onRestart}>Clear my earlier answers</button> · </>}
        <button type="button" className={styles.quiet} disabled={busy} onClick={onSkip}>Skip setup and look around</button>
      </p>
    </>
  );
}

export function AboutStep({ answers, update }: StepProps) {
  return (
    <>
      <StepHead title="First, a little" accent="about you" lead="This changes how much we explain and where we point any extra money." />
      <Choices legend="Have you budgeted before?" options={experiences} value={answers.experience} onChange={(experience) => update({ experience })} />
      <Choices legend="What would help you most right now?" options={focuses} value={answers.focus} onChange={(focus) => update({ focus })} columns={2} />
      {answers.focus === "save" && (
        <label className={styles.field}><span>What are you saving for? (optional)</span>
          <input value={answers.savingFor} maxLength={60} placeholder="A used car, a wedding, a move" onChange={(event) => update({ savingFor: event.target.value })} /></label>
      )}
    </>
  );
}

const lesson = [
  { say: "You just got paid $1,000. It’s sitting in your bank account. Normally you’d spend it and hope it lasts.", money: 1000, rent: 0, food: 0, car: 0, button: "Give it jobs" },
  { say: "Instead, you split it up right away. Each envelope holds money for one thing. Your cash is still in the bank; this is your plan for it.", money: 0, rent: 600, food: 300, car: 100, button: "Buy $80 of groceries", active: "food" },
  { say: "You paid with your normal debit card, then recorded it. Only the Groceries envelope went down, so rent is still safe.", money: 0, rent: 600, food: 220, car: 100, button: "The car needs $140", active: "food" },
  { say: "The car envelope only has $100. No panic: move $40 from Groceries. You chose where it came from, and nothing went on a card.", money: 0, rent: 600, food: 180, car: 0, button: "Start over", active: "car" },
];
export function HowStep({ answers }: StepProps) {
  const [at, setAt] = useState(0);
  const now = lesson[at];
  return (
    <>
      <StepHead title="Envelopes, in" accent="30 seconds" lead={answers.experience === "tracker"
        ? "Tracking apps tell you where your money went. Envelopes let you decide before you spend it. Tap through to see it work."
        : "People used to put cash in paper envelopes marked Rent, Food and Gas. This works the same way. Tap through to see it."} />
      <div className={styles.demo}>
        <div className={styles.demoMoney}><span>Money without a job</span><b>${now.money.toLocaleString("en-US")}</b></div>
        <div className={styles.demoEnvelopes}>
          {([["rent", "Rent"], ["food", "Groceries"], ["car", "Car repairs"]] as const).map(([key, name]) => (
            <div key={key} className={styles.demoEnvelope} data-active={now.active === key || undefined}><strong>${now[key]}</strong><span>{name}</span></div>
          ))}
        </div>
        <p className={styles.demoSay} aria-live="polite">{now.say}</p>
        <button type="button" className={`${styles.secondary} ${styles.small}`} onClick={() => setAt((at + 1) % lesson.length)}>{now.button}</button>
      </div>
      <Note title="The one habit that makes it work">Record what you spend. It takes a few seconds each time, and you can also import from your bank.</Note>
    </>
  );
}

export function BoostStep({ answers, update, replace, state, today }: StepProps) {
  const [working, setWorking] = useState<"story" | "file" | null>(null);
  const [error, setError] = useState<{ where: "story" | "file"; text: string } | null>(null);
  const [found, setFound] = useState<string[] | null>(null);
  const [reading, setReading] = useState<StatementReading | null>(null);
  const [places, setPlaces] = useState<UnknownPlace[]>([]);
  const [over, setOver] = useState(false);
  const lines = useRef<StatementLine[]>([]);
  const fileNames = useRef<string[]>([]);

  async function readFiles(files: File[]) {
    if (!files.length || working) return;
    setWorking("file"); setError(null);
    try {
      for (const file of files) {
        if (file.size > 10_000_000) throw new Error("That file is larger than 10 MB. Try one month at a time.");
        const kind = file.name.toLowerCase().split(".").pop();
        if (kind !== "csv" && kind !== "pdf") throw new Error("Use a CSV or PDF statement from your bank’s website.");
        let read: StatementLine[];
        if (kind === "csv") {
          const { parseCSVFile } = await import("@/lib/csv-parser");
          read = (await parseCSVFile(file, { skipTemplate: true })).transactions;
        } else {
          const body = new FormData();
          body.append("file", file);
          const response = await fetch("/api/import/process-pdf", { method: "POST", body });
          const data = await response.json().catch(() => null);
          if (!response.ok) throw new Error("We couldn’t read that PDF. If your bank offers a CSV download, that usually works better.");
          read = data.transactions;
        }
        if (fileNames.current.includes(`${file.name}:${file.size}`)) continue;
        fileNames.current.push(`${file.name}:${file.size}`);
        lines.current = [...lines.current, ...read];
      }
      const result = readStatement(lines.current, today);
      if (!result || (!result.groups.length && !result.income.length && !result.unknown.length)) throw new Error("We couldn’t find any purchases or deposits in that file. You can answer the questions instead.");
      setReading(result); setPlaces(result.unknown);
    } catch (problem) {
      setError({ where: "file", text: problem instanceof Error ? problem.message : "We couldn’t read that file." });
    } finally { setWorking(null); }
  }
  async function readStory() {
    if (working) return;
    setWorking("story"); setError(null); setFound(null);
    try {
      const { facts } = await budgetRequest<{ facts: StoryFacts }>("/api/setup/understand", { budgetId: state.budgetId, today, story: answers.story });
      const result = mergeStory(answers, facts, today);
      replace(result.answers); setFound(result.found);
    } catch (problem) {
      setError({ where: "story", text: requestMessage(problem, "We couldn’t read that. Try again.") });
    } finally { setWorking(null); }
  }
  const range = reading && statementRange(reading);
  return (
    <>
      <StepHead title="Want a" accent="head start?" lead="Both of these are optional. They fill in answers for you to check. You can also just continue and answer as you go." />
      <div className={styles.boost}>
        <section className={styles.boostCard}>
          <h2><FileText size={20} aria-hidden />Use a bank statement</h2>
          <p>Download last month’s statement from your bank, ideally the account you spend from most. We’ll look for paychecks, bills and typical spending.</p>
          {!reading && (
            <div className={styles.drop} data-over={over || undefined} onDragOver={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>
              <strong>{working === "file" ? "Reading your statement…" : "Choose a statement"}</strong>
              <span className={styles.fine}>CSV or PDF. Add two or three months for a better average.</span>
              <input type="file" accept=".csv,.pdf" multiple disabled={!!working} aria-label="Choose a bank statement, CSV or PDF" onChange={(event) => { void readFiles([...(event.target.files ?? [])]); event.target.value = ""; }} />
            </div>
          )}
          {error?.where === "file" && <Note tone="warn">{error.text}</Note>}
          {reading && !answers.statementRead && (
            <>
              <Note title={`Here’s what we found from ${shortDate(reading.from)} to ${shortDate(reading.to)}`} tone={range === "short" ? "warn" : undefined}>
                {range === "short" ? "This covers less than a month, so some amounts may be low." : range === "long" ? "These are monthly averages." : "You’ll be able to change any of this in the next steps."}
              </Note>
              <ul className={styles.found}>
                {reading.income.map((row, index) => <li key={index}><span>{row.name}<small> {row.varies ? "changes each time; this is the lowest" : payFrequencies.find((item) => item.value === row.frequency)?.label.toLowerCase()}</small></span><b>{whole(row.amount)}</b></li>)}
                {reading.groups.map((group) => (
                  <li key={`${group.list}:${group.key}`}><span>{group.name} <small>{group.list === "bills" && group.dueDay ? `around the ${ordinal(group.dueDay)} · ` : ""}{group.places.join(", ")}</small></span>
                    <b>{whole(group.amount)}<small>{group.list === "yearly" ? " in all" : " a month"}</small></b></li>
                ))}
              </ul>
              {places.length > 0 && (
                <div className={styles.rows}>
                  <strong>What are these? <small className={styles.fine}>Leave any you’re not sure about.</small></strong>
                  {places.map((place) => (
                    <label key={place.id} className={styles.unknown}><span>{place.name}<small>{whole(place.monthly)} a month · {place.times === 1 ? "once" : `${place.times} times`}</small></span>
                      <select value={place.choice ?? ""} aria-label={`What is ${place.name}?`} onChange={(event) => setPlaces(places.map((row) => row.id === place.id ? { ...row, choice: event.target.value || null } : row))}>
                        <option value="">Not sure</option>{placeChoices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
                      </select></label>
                  ))}
                </div>
              )}
              <div className={styles.actions} style={{ borderTop: 0, paddingTop: 0, position: "static" }}>
                <button type="button" className={`${styles.primary} ${styles.small}`} onClick={() => replace(mergeStatement(answers, reading, places, today))}>Use these</button>
                <button type="button" className={styles.quiet} onClick={() => { setReading(null); lines.current = []; fileNames.current = []; }}>Don’t use this file</button>
              </div>
            </>
          )}
          {answers.statementRead && <Note tone="good">Added. We’ll show you each one as we go so you can fix anything that’s off.</Note>}
          <p className={styles.fine}>CSV files are read in your browser. PDFs are read on our server and not kept. Only the totals you accept are saved, and none of this goes to AI.</p>
        </section>
        {state.ai && (
          <section className={styles.boostCard}>
            <h2><MessageSquareText size={20} aria-hidden />Tell us in your own words</h2>
            <p>Write it like you’d say it to a friend: what you earn, what you pay, what worries you. Skip anything you don’t know.</p>
            <label className="sr-only" htmlFor="setup-story">Tell us about your money</label>
            <textarea id="setup-story" value={answers.story} maxLength={STORY_LIMIT} disabled={working === "story"} onChange={(event) => update({ story: event.target.value })}
              placeholder="I get paid $1,450 every other Friday. Rent is $1,100 on the 1st and my phone is $55. I have about $900 in checking. I owe around $2,300 on a Visa and I never know if I can afford groceries the week before payday." />
            {error?.where === "story" && <Note tone="warn">{error.text}</Note>}
            {found && <Note tone="good" title={found.length ? "Got it. Here’s what we picked up:" : "We read it, but didn’t find any amounts."}>
              {found.length ? <>{found.join(", ")}. You’ll see each one marked “From your words” as we go.</> : "That’s OK. The next questions will cover it."}</Note>}
            <div>
              <button type="button" className={`${styles.secondary} ${styles.small}`} disabled={!!working || answers.story.trim().length < 10} aria-busy={working === "story"} onClick={() => void readStory()}>
                {working === "story" ? "Reading…" : answers.storyRead ? "Read it again" : "Fill in my answers"}</button>
            </div>
            <p className={styles.fine}>Your words are sent to Google’s Gemini AI to be read. Leave out names and account numbers. It only fills in this form; it never decides amounts or moves money.</p>
          </section>
        )}
      </div>
    </>
  );
}

export function HomeStep({ answers, update }: StepProps) {
  const home = answers.household;
  const set = (patch: Partial<typeof home>) => update({ household: { ...home, ...patch } });
  const yes = (value: boolean | null) => value === null ? null : value ? "yes" : "no";
  const yesNo = [{ value: "yes" as const, title: "Yes" }, { value: "no" as const, title: "No" }];
  return (
    <>
      <StepHead title="Who’s this budget" accent="for?" lead="A few taps here let us suggest the right envelopes and sensible starting amounts." />
      <Choices legend="Are you budgeting on your own or with a partner?" columns={2} value={home.adults === null ? null : String(home.adults) as "1" | "2"}
        options={[{ value: "1", title: "Just me" }, { value: "2", title: "Me and my partner" }]} onChange={(value) => set({ adults: value === "1" ? 1 : 2 })} />
      <Counter label="Kids at home" value={home.kids} onChange={(kids) => set({ kids })} />
      <Choices<HomeKind> legend="Where do you live?" columns={3} value={home.home} onChange={(value) => set({ home: value })}
        options={[{ value: "rent", title: "I rent" }, { value: "own", title: "I own" }, { value: "free", title: "I don’t pay for housing" }]} />
      <Choices legend="Do you have a car?" columns={2} value={yes(home.car)} options={yesNo} onChange={(value) => set({ car: value === "yes" })} />
      <Choices legend="Any pets?" columns={2} value={yes(home.pets)} options={yesNo} onChange={(value) => set({ pets: value === "yes" })} />
    </>
  );
}
export function LifeStep({ answers, update }: StepProps) {
  const home = answers.household;
  // A statement already showed what eating out costs, so there is nothing to ask.
  const eatingKnown = answers.spending.some((row) => row.key === "eating-out" && row.origin !== "guess" && row.amount.trim());
  return (
    <>
      <StepHead title="What’s part of" accent="your life?" lead="Tap everything that fits. Each one adds an envelope, so you don’t have to think up a list. No amounts yet." />
      {!eatingKnown && <Choices legend="How often do you eat out or order in?" columns={2} value={home.eatingOut} onChange={(eatingOut) => update({ household: { ...home, eatingOut } })}
        options={eatingOutChoices.map((choice) => ({ value: choice.value, title: choice.label }))} />}
      <Chips legend="Which of these do you pay for?" options={habitChips.filter((chip) => chip.when?.(home) ?? true)} value={home.habits} onChange={(habits) => update({ household: { ...home, habits } })} />
    </>
  );
}
/** Chips already answered by a story or statement start tapped, once. */
export const openLife = (answers: StepProps["answers"]) => answers.household.habitsAsked ? answers
  : { ...answers, household: { ...answers.household, habitsAsked: true, habits: [...new Set([...answers.household.habits, ...habitsFrom(answers)])] } };
