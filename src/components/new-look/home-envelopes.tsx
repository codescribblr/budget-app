"use client";
import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Pin, Search, X } from "lucide-react";
import type { DashboardActivity } from "@/lib/dashboard-activity";
import { envelopeReviewHref } from "@/lib/envelope-navigation";
import { envelopeLine, usualEnvelopes, worthALook, type ComingUp, type EnvelopeLine } from "@/lib/home-envelopes";
import { money, ordinaryEnvelopes } from "@/lib/new-look";
import { budgetRequest, useBudget } from "./budget-context";
import { EnvelopeReviewPopup } from "./envelopes";
import { HomeEnvelopesSkeleton } from "./home-skeleton";

export function HomeEnvelopes({ activity, error, retry, charges }: {
  activity: DashboardActivity | null;
  error: string | null;
  retry: () => void;
  /** Null while it loads, or when this budget doesn't have Subscriptions & bills. */
  charges: ComingUp[] | null;
}) {
  const { data, today } = useBudget();
  const [query, setQuery] = useState("");
  // What was just tapped, until the next read says the same.
  const [tapped, setTapped] = useState<Record<number, boolean>>({});
  const [saving, setSaving] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  if (!data) return null;

  const pinned = new Set((activity?.pinned ?? []).filter((id) => tapped[id] !== false));
  for (const [id, on] of Object.entries(tapped)) if (on) pinned.add(Number(id));
  const lineOf = (category: Parameters<typeof envelopeLine>[0]) =>
    envelopeLine(category, { charges: charges ?? [], activity, funding: data.funding, today });
  const { usual, others } = usualEnvelopes(data.categories, activity && { ...activity, pinned: [...pinned] });
  const { fix, waiting } = worthALook(others.map(lineOf));
  const wanted = query.trim().toLowerCase();
  const found = wanted ? ordinaryEnvelopes(data.categories).filter(({ name }) => name.toLowerCase().includes(wanted)) : null;

  async function pin(id: number, on: boolean) {
    setSaving(id); setFailed(false);
    setTapped((all) => ({ ...all, [id]: on }));
    try {
      await budgetRequest("/api/new/envelope-pins", { envelope: id, pinned: on }, "PUT");
    } catch {
      setTapped((all) => ({ ...all, [id]: !on }));
      setFailed(true);
    } finally { setSaving(null); }
  }
  const row = (line: EnvelopeLine) => (
    <Row key={line.category.id} line={line} pinned={pinned.has(line.category.id)} saving={saving === line.category.id} ready={!!activity} pin={pin} />
  );

  return (
    <section className="nl-panel nl-home-envelopes" aria-labelledby="home-envelopes-title">
      <div className="nl-section-title">
        <h2 id="home-envelopes-title">Your envelopes</h2>
        <Link href="/new/budget">All envelopes →</Link>
      </div>
      <div className="nl-tx-search nl-home-find">
        <Search size={16} aria-hidden="true" />
        <input type="search" aria-label="Find an envelope" placeholder="Find an envelope" value={query} onChange={(event) => setQuery(event.target.value)} />
        {query && <button type="button" aria-label="Clear search" onClick={() => setQuery("")}><X size={15} aria-hidden="true" /></button>}
      </div>
      {failed && <p className="nl-error" role="alert">That pin couldn’t be saved. Try again.</p>}
      {found ? (
        <>
          {found.length > 0 && <List label="Matching envelopes">{found.map((category) => row(lineOf(category)))}</List>}
          <p className={found.length ? "sr-only" : "nl-home-none"} aria-live="polite">
            {found.length ? `${found.length} found` : `No envelope matches “${query.trim()}”.`}
          </p>
        </>
      ) : !activity && !error ? (
        <HomeEnvelopesSkeleton />
      ) : (
        <>
          {usual.length > 0 && <List label="Envelopes you use most">{usual.map((category) => row(lineOf(category)))}</List>}
          {activity && !usual.length && !fix.length && <p className="nl-home-none">Envelopes you use will show up here. Find one above to pin it.</p>}
          {fix.length > 0 && (
            <>
              <h3>Also worth a look</h3>
              <List label="Also worth a look">{fix.map(row)}</List>
            </>
          )}
          {waiting.length > 0 && (
            <details className="nl-home-waits">
              <summary>
                {waiting.length === 1 ? "1 more envelope has" : `${waiting.length} more envelopes have`} payments coming up, {money(waiting.reduce((sum, line) => sum + line.comingCents, 0) / 100)} in all. {waiting[0].month}’s funding covers {waiting.length === 1 ? "it" : "them"}.
              </summary>
              <List label="Payments that the month’s funding covers">{waiting.map(row)}</List>
            </details>
          )}
        </>
      )}
      {error && (
        <div className="nl-home-read-error" role="alert">
          We couldn’t load which envelopes you use most.{" "}
          <button type="button" className="nl-text-button" onClick={retry}>Try again</button>
        </div>
      )}
      <EnvelopeReviewPopup path="/new" />
    </section>
  );
}

function List({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <div className="nl-home-line nl-home-line-head" aria-hidden="true"><span>Envelope</span><span>Each month</span><span>Balance</span></div>
      <ul className="nl-home-lines" aria-label={label}>{children}</ul>
    </>
  );
}

function Row({ line: { category, note, problem, tone }, pinned, saving, ready, pin }: {
  line: EnvelopeLine;
  pinned: boolean;
  saving: boolean;
  ready: boolean;
  pin: (id: number, on: boolean) => void;
}) {
  const params = useSearchParams();
  return (
    <li className="nl-home-line" data-tone={tone ?? undefined}>
      <span className="nl-home-line-name">
        <button
          type="button" className="nl-home-pin" aria-pressed={pinned} aria-label={`Pin ${category.name} to home`} title={pinned ? "Unpin" : "Pin to the top"}
          disabled={!ready || saving} onClick={() => pin(category.id, !pinned)}
        >
          <Pin size={15} aria-hidden="true" />
        </button>
        <Link scroll={false} href={envelopeReviewHref(category.id, tone === "over" ? "adjust" : "activity", params.toString(), "/new")}>{category.name}</Link>
      </span>
      {(note || problem) && (
        <span className="nl-home-line-note">
          {note}
          {note && problem && <span aria-hidden="true"> · </span>}
          {problem && <strong>{problem}</strong>}
        </span>
      )}
      <span className="nl-home-line-month">{money(category.monthly_amount)}<span className="nl-home-line-unit"> a month</span></span>
      <strong className="nl-home-line-balance"><span className="sr-only">Balance </span>{money(category.current_balance)}</strong>
    </li>
  );
}
