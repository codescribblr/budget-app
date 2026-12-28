"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { money } from "@/lib/new-look";
import { useBudget } from "./budget-context";

export function PageHeading({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="nl-page-heading">
      <div>
        <p className="nl-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {children}
    </div>
  );
}
export function ReadOnlyNotice() {
  const { canEdit, refreshing, error, online } = useBudget();
  if (!online)
    return (
      <p className="nl-notice">
        You’re offline. Your edits stay here; reconnect before saving.
      </p>
    );
  return canEdit || refreshing || error ? null : (
    <p className="nl-notice">
      You have read-only access to this budget. You can look at everything,
      but you can’t make changes.
    </p>
  );
}
/** Stays in view while there are edits to save. */
export function SaveBar({
  title,
  description,
  label,
  save,
  discard,
  saving,
  disabled = false,
  sticky = true,
}: {
  title: string;
  description: React.ReactNode;
  label: string;
  save: () => Promise<unknown>;
  discard: () => void;
  saving: boolean;
  disabled?: boolean;
  sticky?: boolean;
}) {
  const { error, refreshing } = useBudget();
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  async function run() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await save();
    } catch {
      toast.error("Changes could not be saved. Please try again.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className={`nl-savebar${sticky ? "" : " nl-footer-inline"}`}
      aria-label="Save changes"
    >
      <div>
        <strong>{title}</strong>
        <p aria-live="polite">{description}</p>
      </div>
      <div className="nl-page-actions">
        <button className="nl-secondary" disabled={busy || saving} onClick={discard}>
          Discard
        </button>
        <button
          className="nl-primary"
          disabled={disabled || busy || saving || !!error || refreshing}
          onClick={() => void run()}
        >
          {busy ? "Saving…" : label}
        </button>
      </div>
    </section>
  );
}
export function AvailableCalculation() {
  const { data } = useBudget();
  if (!data) return null;
  const s = data.summary;
  return (
    <details className="nl-calculation">
      <summary>How available to save is calculated</summary>
      <dl>
        <div>
          <dt>Included account balances</dt>
          <dd>{money(s.total_monies)}</dd>
        </div>
        <div>
          <dt>Envelope balances (including buffer)</dt>
          <dd>− {money(s.total_envelopes)}</dd>
        </div>
        <div>
          <dt>Included credit card balances owed</dt>
          <dd>− {money(s.total_credit_card_balances)}</dd>
        </div>
        <div>
          <dt><Link href="/new/pending-checks">Pending checks & deposits</Link></dt>
          <dd>{money(s.total_pending_checks)}</dd>
        </div>
        <div>
          <dt>Available to save</dt>
          <dd>{money(s.current_savings)}</dd>
        </div>
      </dl>
      <p>
        Based on recorded balances. Unimported spending may not be reflected in
        your envelopes.
      </p>
    </details>
  );
}
