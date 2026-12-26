"use client";
import { useId, useState } from "react";
import { columnProblem, type ColumnChoice, type ColumnField, type ColumnQuestion } from "@/lib/import/budget-apps/columns";

const fields: { field: ColumnField; label: string; none?: string; help?: string }[] = [
  { field: "date", label: "Date", none: "There isn’t one", help: "Without dates, we’ll read it as a list of planned amounts." },
  { field: "category", label: "Category or envelope" },
  { field: "amount", label: "Amount", help: "If money in has its own column, choose money out here." },
  { field: "moneyIn", label: "Money in", none: "It’s in the same column" },
  { field: "payee", label: "Store or person", none: "There isn’t one" },
  { field: "account", label: "Account", none: "There isn’t one" },
  { field: "memo", label: "Notes", none: "There isn’t one" },
];
/** Asks which column is which when a file comes from an app we don't know. Each choice shows a real value. */
export default function MatchColumns({ question, busy, className, buttonClass, onUse }: { question: ColumnQuestion; busy: boolean; className: string; buttonClass: string; onUse: (choice: ColumnChoice) => void }) {
  const [choice, setChoice] = useState(question.guess), [problem, setProblem] = useState<string | null>(null), id = useId();
  return (
    <div className={className} role="group" aria-labelledby={`${id}-title`}>
      <div><h3 id={`${id}-title`}>Which column is which?</h3><p>We haven’t seen this app’s file before, so please check our guesses. The text after each name is from your file.</p></div>
      {fields.map(({ field, label, none, help }) => (
        <label key={field} htmlFor={`${id}-${field}`}><span>{label}</span>
          <select id={`${id}-${field}`} value={choice[field]} disabled={busy} aria-describedby={help ? `${id}-${field}-help` : undefined} onChange={(event) => { setChoice({ ...choice, [field]: Number(event.target.value) }); setProblem(null); }}>
            <option value={-1}>{none ?? "Choose a column"}</option>
            {choice.header.map((name, at) => <option key={at} value={at}>{name || `Column ${at + 1}`}{question.samples[at] ? `: ${question.samples[at]}` : ""}</option>)}
          </select>
          {help && <small id={`${id}-${field}-help`}>{help}</small>}
        </label>
      ))}
      {problem && <p role="alert">{problem}</p>}
      <div><button type="button" className={buttonClass} disabled={busy} aria-busy={busy} onClick={() => { const issue = columnProblem(choice); setProblem(issue); if (!issue) onUse(choice); }}>{busy ? "Reading…" : "Use these columns"}</button></div>
    </div>
  );
}
