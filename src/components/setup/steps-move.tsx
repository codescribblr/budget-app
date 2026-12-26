"use client";
import { useState } from "react";
import { FileUp, Split } from "lucide-react";
import MatchColumns from "@/components/import/MatchColumns";
import RowIssues from "@/components/import/RowIssues";
import { appName, budgetApps, budgetFileTypes, findApp, type AppId } from "@/lib/import/budget-apps/apps";
import type { ColumnChoice, ColumnQuestion } from "@/lib/import/budget-apps/columns";
import { readOldBudget, type OldBudget } from "@/lib/import/budget-apps/read";
import type { OldFiles } from "@/lib/import/budget-apps/tables";
import { leftOut, type RowFixes } from "@/lib/import/issues";
import { everyLabels, monthOptions } from "@/lib/setup/catalog";
import { joinRows, listNames, moveTo, planMove, type MoveList, type MoveNote, type MoveRow } from "@/lib/setup/move";
import { amountText, dollars, parseAmount } from "@/lib/setup/plan";
import { Choices, Money, Note, StepHead } from "./controls";
import type { StepProps } from "./setup-flow";
import styles from "./setup.module.css";

/** The other app's files, held in memory only. After a reload someone chooses them again. */
export interface MoveWork { files: File[]; opened: OldFiles; fixes: RowFixes; budget: OldBudget; rows: MoveRow[]; notes: MoveNote[]; history: boolean; /** Set when someone told us which column is which. */ choice?: ColumnChoice | null }
export function makeWork(files: File[], opened: OldFiles, fixes: RowFixes, today: string, history = true, choice: ColumnChoice | null = null): MoveWork {
  const budget = readOldBudget(opened, fixes), { rows, notes } = planMove(budget, today);
  return { files, opened, fixes, budget, rows, notes, history, choice };
}
const fileKey = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;
const many = (count: number, one: string, more = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : more}`;
/** "October 3, 2025" tells an old date from a recent one; the year matters here. */
const day = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function BringStep({ answers, today, work, onWork, onPaste }: StepProps & { work: MoveWork | null; onWork: (work: MoveWork | null) => void; onPaste: () => void }) {
  const [app, setApp] = useState<AppId | null>(work?.budget.app ?? (findApp(answers.move?.app)?.id ?? null));
  const [working, setWorking] = useState(false), [error, setError] = useState<string | null>(null), [over, setOver] = useState(false);
  const [asking, setAsking] = useState<{ question: ColumnQuestion; files: File[] } | null>(null);
  const chosen = findApp(app), budget = work?.budget, open = budget?.issues.filter((issue) => issue.kind !== "left") ?? [], unread = open.filter((issue) => issue.kind === "fix" && !work?.fixes[issue.id]?.include).length;

  async function read(added: File[], choice = work?.choice ?? null, only = false) {
    if (!added.length || working) return;
    setWorking(true); setError(null);
    try {
      const { openOldBudget } = await import("@/lib/import/budget-apps/tables"), before = only ? [] : work?.files ?? [], known = new Set(before.map(fileKey)), files = [...before, ...added.filter((file) => !known.has(fileKey(file)))];
      const opened = await openOldBudget(files, choice);
      if (!opened && !choice) {
        const question = await (await import("@/lib/import/budget-apps/columns")).askColumns(added);
        if (question) { setAsking({ question, files }); setWorking(false); return; }
      }
      if (!opened) throw new Error(`We couldn’t find a budget in ${added.length === 1 ? "that file" : "those files"}. Look for one with dates, amounts and categories.`);
      const next = makeWork(files, opened, work?.fixes ?? {}, today, work?.history ?? true, choice);
      if (!next.budget.transactions.length && !next.rows.some((row) => row.list !== "leave")) throw new Error("We couldn’t read any amounts in that file. Try exporting it again.");
      onWork(next); setApp(next.budget.app); setAsking(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "We couldn’t read that file."); }
    setWorking(false);
  }
  const askAgain = async () => {
    const question = work && await (await import("@/lib/import/budget-apps/columns")).askColumns(work.files);
    if (question) setAsking({ question: work.choice ? { ...question, guess: work.choice } : question, files: work.files }); else setError("We couldn’t find columns to match in that file.");
  };
  const match = asking && <MatchColumns key={asking.files.map(fileKey).join()} question={asking.question} busy={working} className={styles.match} buttonClass={`${styles.primary} ${styles.small}`} onUse={(choice) => void read(asking.files, choice, true)} />;
  const drop = (label: string, title: string) => (
    <div className={styles.drop} data-over={over || undefined} onDragOver={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>
      <FileUp size={22} aria-hidden /><strong>{working ? "Reading your budget…" : title}</strong>
      <span className={styles.fine}>ZIP, CSV or Excel. You can choose several files at once.</span>
      <input type="file" multiple accept={budgetFileTypes} disabled={working} aria-label={label} aria-busy={working} onChange={(event) => { void read([...(event.target.files ?? [])]); event.target.value = ""; }} />
    </div>
  );
  return (
    <>
      <StepHead title="Bring your budget" accent="with you" lead="We’ll use what you planned and what you really spent to suggest a better setup. You approve everything before it’s created." />
      {!work && answers.move && <Note tone="good" title={`Your ${appName(answers.move.app as AppId)} budget is already filled in`}>Continue to keep going. {answers.move.history ? "We’ll ask for the file once more at the end to bring over your history. " : ""}To start again from the file, choose it below.</Note>}
      <Choices<AppId> legend="Where is your budget now?" columns={3} value={app} onChange={(value) => { setApp(value); setError(null); }} options={budgetApps.map((item) => ({ value: item.id, title: item.name }))} />
      {chosen && !work && (
        <section className={styles.boostCard} aria-label={`Get your files from ${chosen.name}`}>
          <h2>{chosen.id === "other" ? "Get your files" : `Get your files from ${chosen.name}`}</h2>
          <ol className={styles.howto}>{chosen.steps.map((step) => <li key={step}>{step}</li>)}</ol>
          {drop(`Choose files from ${chosen.name}`, asking ? "Choose a different file" : "Choose your files")}
          {match}
          {error && <Note tone="warn">{error}</Note>}
          {chosen.missing.length > 0 && <p className={styles.fine}>{chosen.name}’s file leaves out {listNames(chosen.missing.map((item) => item[0].toLowerCase() + item.slice(1)))}, so those can’t come over.</p>}
          <p className={styles.fine}>Your file is read in your browser and isn’t kept. None of it goes to AI. No file? <button type="button" className={styles.inlineButton} onClick={onPaste}>Paste a list instead</button></p>
        </section>
      )}
      {work && budget && (
        <section className={styles.boostCard} aria-label="What we read">
          <h2>{budget.app === "other" ? "We read your budget" : `We read your ${appName(budget.app)} budget`}</h2>
          <ul className={styles.found}>
            {budget.transactions.length > 0 && <li><span>Transactions<small> {budget.from && budget.to ? `${day(budget.from)} to ${day(budget.to)}` : ""}</small></span><b>{budget.transactions.length.toLocaleString("en-US")}</b></li>}
            <li><span>Categories<small> {budget.plan.length ? "with the amounts you planned" : "without planned amounts, so we’ll use your spending"}</small></span><b>{[...budget.categories.values()].filter((item) => item.role === "spend").length}</b></li>
            {budget.accounts.length > 0 && <li><span>Accounts and cards<small> {listNames(budget.accounts.filter((item) => !item.closed).map((item) => item.name), 3)}</small></span><b>{budget.accounts.length}</b></li>}
          </ul>
          {budget.warnings.map((warning) => <Note key={warning} tone="warn">{warning}</Note>)}
          {budget.issues.length > 0 && (
            <details className={styles.unread} open={unread > 0 || undefined}>
              <summary>{unread ? `We couldn’t read ${many(unread, "row")}` : open.length ? "We worked out a few rows that looked off" : `${many(budget.issues.length, "row")} won’t come over`}</summary>
              <div><RowIssues issues={budget.issues} fixes={work.fixes} onChange={(fixes) => onWork(makeWork(work.files, work.opened, fixes, today, work.history))} /></div>
            </details>
          )}
          {match}
          {error && <Note tone="warn">{error}</Note>}
          {drop("Add another file", "Add another file")}
          <div>{budget.app === "other" && !asking && <button type="button" className={styles.quiet} onClick={() => void askAgain()}>Match the columns myself</button>}<button type="button" className={styles.quiet} onClick={() => { onWork(null); setError(null); setAsking(null); }}>Use different files</button></div>
        </section>
      )}
    </>
  );
}

const groups: { list: MoveList; title: string; lead?: string }[] = [
  { list: "bills", title: "Monthly bills" }, { list: "spending", title: "Day to day" }, { list: "yearly", title: "Once in a while", lead: "The amount is the whole cost. We’ll spread it over the months." },
  { list: "saving", title: "Savings", lead: "How much you want to add each month." }, { list: "leave", title: "Not coming along", lead: "These won’t be envelopes. Their past transactions still come over if you bring your history." },
];
const kinds: { value: MoveList; label: string }[] = [{ value: "bills", label: "Monthly bill" }, { value: "spending", label: "Day to day" }, { value: "yearly", label: "Once in a while" }, { value: "saving", label: "Savings" }, { value: "leave", label: "Leave behind" }];

export function BetterStep({ today, work, onWork }: StepProps & { work: MoveWork; onWork: (work: MoveWork) => void }) {
  const { rows, budget } = work, before = [...budget.categories.values()].filter((item) => item.role === "spend").length, kept = rows.filter((row) => row.list !== "leave"), left = leftOut(budget.issues), missing = findApp(budget.app)?.missing ?? [];
  const set = (next: MoveRow[]) => onWork({ ...work, rows: next }), swap = (id: string, ...into: MoveRow[]) => set(rows.flatMap((row) => row.id === id ? into : [row]));
  const choose = (row: MoveRow, value: string) => {
    if (!value.startsWith("join:")) return swap(row.id, moveTo(row, value as MoveList));
    const target = rows.find((item) => item.id === value.slice(5));
    if (target) set(rows.flatMap((item) => item.id === row.id ? [] : item.id === target.id ? [joinRows(target, row)] : [item]));
  };
  const held = Math.round(rows.reduce((total, row) => total + (row.list === "leave" ? 0 : row.held), 0) * 100) / 100, loose = Math.round(rows.reduce((total, row) => total + (row.list === "leave" ? row.held : 0), 0) * 100) / 100;
  return (
    <>
      <StepHead title="Here’s a" accent="better version" lead={`Your ${many(before, "category", "categories")} would become ${many(kept.length, "envelope")}, based on what really happened. Change anything you like.`} />
      {work.notes.length > 0 && <ul className={styles.insights} aria-label="What we noticed">{work.notes.map((note) => <li key={note.title}><strong>{note.title}</strong><span>{note.body}</span></li>)}</ul>}
      {groups.map(({ list, title, lead }) => {
        const found = rows.filter((row) => row.list === list);
        if (!found.length) return null;
        return (
          <section key={list} className={styles.group} aria-label={title}>
            <header><h2>{title}</h2><span>{found.length}</span></header>
            {lead && <p className={styles.fine} style={{ padding: "0 4px 6px" }}>{lead}</p>}
            <ul>
              {found.map((row) => (
                <li key={row.id} className={styles.moveRow} data-left={list === "leave" || undefined}>
                  <div className={styles.name}>
                    {list === "leave" ? <strong>{row.name}</strong> : <input aria-label={`Name of ${row.name}`} value={row.name} maxLength={60} onChange={(event) => swap(row.id, { ...row, name: event.target.value })} />}
                    <span className={styles.meta}><small>{row.reason}{row.held > 0 && !row.reason.includes("saved so far") ? ` · ${dollars(row.held)} in it now` : ""}</small>
                      {row.parts && <button type="button" onClick={() => swap(row.id, ...row.parts!)}><Split size={13} aria-hidden /> Split up</button>}</span>
                  </div>
                  {list === "leave" ? <span /> : <RowAmount row={row} onSave={(amount) => swap(row.id, { ...row, amount })} />}
                  <select aria-label={`What to do with ${row.name}`} value={row.list} onChange={(event) => choose(row, event.target.value)}>
                    {kinds.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
                    <optgroup label="Combine with">{kept.filter((item) => item.id !== row.id).map((item) => <option key={item.id} value={`join:${item.id}`}>{item.name}</option>)}</optgroup>
                  </select>
                  {list === "yearly" && (
                    <div className={styles.moveWhen}>
                      <label><span>How often</span><select value={row.every} onChange={(event) => swap(row.id, { ...row, every: event.target.value as MoveRow["every"] })}>{everyLabels.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                      <label><span>Next one</span><select value={row.nextMonth} onChange={(event) => swap(row.id, { ...row, nextMonth: event.target.value })}><option value="">No set month</option>{monthOptions(today).map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {held > 0 && <Note title={`${dollars(held)} is already in these envelopes`}>We’ll put that money back where it was once you’ve checked your account balances.{loose > 0 ? ` The ${dollars(loose)} in categories you’re leaving behind will be free to use anywhere.` : ""}</Note>}
      {budget.transactions.length > 0 && (
        <section className={styles.boostCard} aria-label="Your history">
          <h2>Your history</h2>
          <label className={styles.tick}><input type="checkbox" checked={work.history} onChange={(event) => onWork({ ...work, history: event.target.checked })} />
            <span><strong>Bring over {many(budget.transactions.length, "past transaction")}</strong><br /><span className={styles.fine}>From {day(budget.from!)} to {day(budget.to!)}, with split purchases, tags and notes. They show up in your reports and never change what’s in an envelope.</span></span></label>
        </section>
      )}
      {(missing.length > 0 || left.length > 0) && (
        <details className={styles.unread}>
          <summary>What doesn’t come over</summary>
          <div className={styles.fine}>
            {missing.length > 0 && <p>{appName(budget.app)}’s file doesn’t include {listNames(missing.map((item) => item[0].toLowerCase() + item.slice(1)))}.</p>}
            {left.length > 0 && <ul className={styles.plainList}>{left.map((group) => <li key={group.message}>{group.message}: {many(group.rows.length, "row")}</li>)}</ul>}
          </div>
        </details>
      )}
    </>
  );
}
function RowAmount({ row, onSave }: { row: MoveRow; onSave: (amount: number) => void }) {
  const [text, setText] = useState<string | null>(null), shown = text ?? amountText(row.amount), value = parseAmount(shown), wrong = value === null || value < 0;
  return <Money label={`${row.name}, ${row.list === "yearly" ? "whole cost" : "each month"}`} value={shown} invalid={wrong} onChange={setText} onBlur={() => { if (text !== null && !wrong && value !== row.amount) onSave(value!); setText(null); }} />;
}
