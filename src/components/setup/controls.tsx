"use client";
import { BudgetRequestError } from "@/lib/budget-request";
import { useId, type ReactNode } from "react";
import { Check, Plus, X } from "lucide-react";
import type { Origin } from "@/lib/setup/types";
import { ordinal } from "@/lib/setup/schedule";
import styles from "./setup.module.css";

export type Problem = { message: string; field?: string } | null;

export function StepHead({ title, accent, lead }: { title: string; accent?: string; lead?: ReactNode }) {
  return (
    <header className={styles.head}>
      <h1 tabIndex={-1} data-step-title>{title}{accent && <> <em>{accent}</em></>}</h1>
      {lead && <p>{lead}</p>}
    </header>
  );
}

/** Large one-tap answers. Real radio inputs, so arrow keys and screen readers work as expected. */
export function Choices<T extends string>({ legend, hideLegend, options, value, onChange, columns = 1 }: {
  legend: string; hideLegend?: boolean; options: { value: T; title: string; body?: string; icon?: ReactNode }[]; value: T | null; onChange: (value: T) => void; columns?: 1 | 2 | 3;
}) {
  const name = useId();
  return (
    <fieldset className={styles.choices} data-columns={columns}>
      <legend className={hideLegend ? "sr-only" : undefined}>{legend}</legend>
      <div>
        {options.map((option) => (
          <label key={option.value} data-on={value === option.value}>
            <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
            {option.icon}
            <span><strong>{option.title}</strong>{option.body && <small>{option.body}</small>}</span>
            <Check size={18} aria-hidden />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
export function Chips({ legend, options, value, onChange }: { legend: string; options: { key: string; label: string }[]; value: string[]; onChange: (value: string[]) => void }) {
  return (
    <fieldset className={styles.chips}>
      <legend>{legend}</legend>
      <div>
        {options.map((option) => {
          const on = value.includes(option.key);
          return (
            <label key={option.key} data-on={on}>
              <input type="checkbox" checked={on} onChange={() => onChange(on ? value.filter((key) => key !== option.key) : [...value, option.key])} />
              {on ? <Check size={15} aria-hidden /> : <Plus size={15} aria-hidden />}{option.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
export function Counter({ label, value, onChange, max = 10 }: { label: string; value: number; onChange: (value: number) => void; max?: number }) {
  return (
    <div className={styles.counter} role="group" aria-label={label}>
      <span>{label}</span>
      <button type="button" aria-label={`One fewer: ${label}`} disabled={value === 0} onClick={() => onChange(value - 1)}>−</button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={`One more: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}

export function Field({ label, hint, children, wide }: { label: string; hint?: ReactNode; children: ReactNode; wide?: boolean }) {
  return <label className={styles.field} data-wide={wide || undefined}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export function Money({ value, onChange, label, id, invalid, onBlur }: { value: string; onChange: (value: string) => void; label?: string; id?: string; invalid?: boolean; onBlur?: () => void }) {
  return (
    <span className={styles.money}>
      <span aria-hidden>$</span>
      <input inputMode="decimal" autoComplete="off" placeholder="0" maxLength={14} aria-label={label} id={id} value={value} aria-invalid={invalid || undefined}
        onBlur={onBlur} onFocus={(event) => event.target.select()} onChange={(event) => onChange(event.target.value)} />
    </span>
  );
}
export function DaySelect({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return (
    <select value={value} aria-label={label} onChange={(event) => onChange(event.target.value)}>
      <option value="">Not sure</option>
      {Array.from({ length: 31 }, (_, index) => <option key={index} value={index + 1}>{ordinal(index + 1)}</option>)}
    </select>
  );
}

const originText: Partial<Record<Origin, string>> = { story: "From your words", statement: "From your statement", app: "From your old budget", guess: "Our guess" };
/** Says where a figure came from, so nobody mistakes a guess for a fact. */
export function OriginTag({ origin, check }: { origin?: Origin; check?: boolean }) {
  if (check) return <span className={styles.tag} data-check>Please check this</span>;
  const text = origin && originText[origin];
  return text ? <span className={styles.tag} data-guess={origin === "guess" || undefined}>{text}</span> : null;
}
export function RemoveRow({ name, onClick }: { name: string; onClick: () => void }) {
  return <button type="button" className={styles.remove} aria-label={`Remove ${name || "this row"}`} onClick={onClick}><X size={17} aria-hidden /></button>;
}
export function AddChips({ label, options, onAdd, onCustom, customLabel = "Something else" }: { label: string; options: { key: string; name: string; hint?: string }[]; onAdd: (key: string) => void; onCustom: () => void; customLabel?: string }) {
  return (
    <div className={styles.add} role="group" aria-label={label}>
      <span>{label}</span>
      {options.map((option) => <button type="button" key={option.key} title={option.hint} onClick={() => onAdd(option.key)}><Plus size={14} aria-hidden />{option.name}</button>)}
      <button type="button" data-custom onClick={onCustom}><Plus size={14} aria-hidden />{customLabel}</button>
    </div>
  );
}
export function Note({ children, tone, title }: { children: ReactNode; tone?: "warn" | "good"; title?: string }) {
  return <div className={styles.note} data-tone={tone}>{title && <strong>{title}</strong>}<div>{children}</div></div>;
}
/** The server's own words when it answered; a plain explanation when the connection never got that far. */
export const requestMessage = (error: unknown, offline: string) => error instanceof BudgetRequestError ? error.message : offline;
