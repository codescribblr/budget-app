"use client";
import { useState, type ReactNode } from "react";
import { budgetRequest } from "./budget-context";
import { NativeSelect } from "./native-select";

export type FeedbackKind = "suggestion" | "problem" | "missing" | "positive";

/** What somebody is writing to us. Whoever shows the form keeps it, so closing a dialog doesn't lose the message. */
export function useFeedback(page: string, first: FeedbackKind) {
  const [kind, setKind] = useState(first);
  const [comment, setComment] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const ready = comment.trim().length >= 5;
  /** True once it's saved. Trying again sends the same one, so it can't arrive twice. */
  async function send() {
    if (sending || !ready) return false;
    setSending(true);
    setError("");
    const id = requestId ?? crypto.randomUUID();
    setRequestId(id);
    try {
      await budgetRequest("/api/interface-feedback", { id, kind, comment: comment.trim(), page });
      setComment("");
      setRequestId(null);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn’t send. Your message is still here, so please try again.");
      return false;
    } finally {
      setSending(false);
    }
  }
  return {
    kind, comment, sending, error, ready, send,
    setKind: (value: FeedbackKind) => { setKind(value); setRequestId(null); },
    setComment: (value: string) => { setComment(value); setRequestId(null); },
  };
}

export function FeedbackForm({ feedback, kinds, kindLabel, label, placeholder, note, submit, onSent, onCancel }: {
  feedback: ReturnType<typeof useFeedback>;
  kinds: readonly (readonly [FeedbackKind, string])[];
  kindLabel: string;
  label: string;
  placeholder: string;
  note: ReactNode;
  submit: string;
  onSent: () => void;
  onCancel?: () => void;
}) {
  const { kind, comment, sending, error, ready, send, setKind, setComment } = feedback;
  return (
    <form className="nl-form" aria-busy={sending} onSubmit={async (event) => { event.preventDefault(); if (await send()) onSent(); }}>
      <label>
        {kindLabel}
        <NativeSelect aria-label={kindLabel} value={kind} disabled={sending} onChange={(event) => setKind(event.target.value as FeedbackKind)}>
          {kinds.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </NativeSelect>
      </label>
      <label>
        {label}
        <textarea rows={5} minLength={5} maxLength={4000} required value={comment} disabled={sending} onChange={(event) => setComment(event.target.value)} placeholder={placeholder} />
      </label>
      <small>{note}</small>
      {error && <p role="alert" className="nl-error">{error}</p>}
      <div className="nl-form-actions">
        {onCancel && <button type="button" className="nl-secondary" disabled={sending} onClick={onCancel}>Cancel</button>}
        <button className="nl-primary" disabled={sending || !ready}>{sending ? "Sending…" : submit}</button>
      </div>
    </form>
  );
}
