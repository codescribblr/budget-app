"use client";
import { useState } from "react";
import Link from "next/link";
import { useArticleFeedback } from "@/components/help/use-article-feedback";

export function Helpful({ slug }: { slug: string }) {
  const { state, save, restart } = useArticleFeedback(`/new/help/${slug}`);
  const [no, setNo] = useState(false);
  const [missing, setMissing] = useState("");
  const saving = state === "saving";
  return (
    <section className="nl-help-helpful" aria-labelledby="help-helpful" aria-busy={saving}>
      <h2 id="help-helpful">Did this help?</h2>
      {state === "saved" ? (
        <p role="status">{no ? <>Thanks, we’ll work on it. If you still need an answer, <Link href={`/new/help/contact?about=${slug}`}>send us a message</Link>.</> : "Thanks for telling us."}</p>
      ) : no ? (
        <form onSubmit={(event) => { event.preventDefault(); void save(false, missing); }}>
          <label htmlFor="help-missing">What were you hoping to find? You can leave this blank.</label>
          <textarea id="help-missing" rows={3} maxLength={2000} value={missing} disabled={saving} onChange={(event) => setMissing(event.target.value)} autoFocus />
          <div>
            <button className="nl-secondary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
            <button type="button" className="nl-text-button" disabled={saving} onClick={() => { restart(); setNo(false); }}>Go back</button>
          </div>
        </form>
      ) : (
        <div>
          <button className="nl-secondary" disabled={saving} onClick={() => void save(true)}>{saving ? "Saving…" : "Yes"}</button>
          <button className="nl-secondary" disabled={saving} onClick={() => { restart(); setNo(true); }}>No</button>
        </div>
      )}
      {state === "failed" && <p role="alert" className="nl-error">That didn’t save. Please try again.</p>}
    </section>
  );
}
