"use client";
import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, TrendingUp, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { changeAlert, wants, wantsUpcoming } from "@/lib/recurring-charges/alerts";
import { yearBefore } from "@/lib/recurring-charges/amounts";
import { rhythms } from "@/lib/recurring-charges/schedule";
import type { AlertType, RecurringCharge } from "@/lib/recurring-charges/types";
import { alertWords, dayAndDate, dollars, fullDate, howSoon, shortDate } from "@/lib/recurring-charges/words";
import { useBudget } from "../budget-context";
import { ReadOnlyNotice } from "../common";
import { useSubscriptions } from "./data";
import { aYear, expected, SaveButton, SwitchRow } from "./parts";

export function SubscriptionDetail() {
  const { charges, hidden } = useSubscriptions();
  const { id } = useParams<{ id: string }>();
  const key = decodeURIComponent(id);
  const charge = [...charges, ...hidden].find((item) => item.key === key);
  return (
    <>
      <Link className="nl-subs-back" href="/new/subscriptions"><ArrowLeft size={16} /> Subscriptions & bills</Link>
      {charge ? (
        <Detail charge={charge} />
      ) : (
        <section className="nl-panel">
          <h2>We can’t find this one</h2>
          <p>It may have been hidden, or its transactions were removed.</p>
          <Link className="nl-primary" href="/new/subscriptions">See them all</Link>
        </section>
      )}
    </>
  );
}

function Detail({ charge }: { charge: RecurringCharge }) {
  const { today } = useSubscriptions();
  const alert = changeAlert(charge, today);
  const change = alert && alertWords(alert, charge, today);
  const Icon = alert?.type === "unusual" ? TriangleAlert : TrendingUp;
  return (
    <>
      <div className="nl-page-heading">
        <div>
          <p className="nl-eyebrow">{charge.kind === "bill" ? "Bill" : "Subscription"}{charge.envelope && ` · ${charge.envelope}`}</p>
          <h1>{charge.name}</h1>
        </div>
      </div>
      <ReadOnlyNotice />
      <div className="nl-two-column">
        <div className="nl-subs-stack">
          {change && (
            <div className="nl-subs-change" data-type={alert!.type}>
              <Icon size={18} aria-hidden="true" />
              <span><strong>{change.title}</strong><small>{change.detail}</small></span>
            </div>
          )}
          <Next charge={charge} />
          <History charge={charge} />
        </div>
        <aside className="nl-subs-stack">
          <OwnAlerts charge={charge} />
          <Why charge={charge} />
        </aside>
      </div>
    </>
  );
}

function Next({ charge }: { charge: RecurringCharge }) {
  const { today, choose } = useSubscriptions();
  const { canEdit } = useBudget();
  const last = charge.purchases.at(-1)!;
  if (charge.status === "unsure")
    return (
      <section className="nl-panel">
        <h2>Does this repeat?</h2>
        <p>We’ve seen {charge.purchases.length} charges, which isn’t enough to be sure. You can skip this and wait for the next one.</p>
        {canEdit && (
          <div className="nl-subs-actions">
            <SaveButton save={() => choose(charge.key, "keep")}>It repeats</SaveButton>
            <SaveButton save={() => choose(charge.key, "hide")}>It doesn’t</SaveButton>
          </div>
        )}
      </section>
    );
  return (
    <section className="nl-panel nl-subs-next">
      <div>
        <p>{charge.nextDate ? "Next charge" : "Looks stopped"}</p>
        <strong>{expected(charge)}</strong>
        <small>
          {!charge.nextDate
            ? `Last charged ${fullDate(last.date)}`
            : charge.nextDate < today
              ? `Expected ${dayAndDate(charge.nextDate)}, not seen yet`
              : `${dayAndDate(charge.nextDate)}, ${howSoon(charge.nextDate, today)}`}
        </small>
      </div>
      <dl>
        <div><dt>How often</dt><dd>{rhythms[charge.rhythm].label}{!charge.rhythmSure && ", we think"}</dd></div>
        {aYear(charge) && <div><dt>Cost</dt><dd>{aYear(charge)}</dd></div>}
        {charge.paidFrom && <div><dt>Paid from</dt><dd>{charge.paidFrom}</dd></div>}
      </dl>
    </section>
  );
}

/** Thirteen charges put the same month last year next to this one. */
const barsShown = 13;
const rowsShown = 6;
function History({ charge: { name, purchases, rhythm } }: { charge: RecurringCharge }) {
  const [all, setAll] = useState(false);
  const latest = purchases.at(-1)!;
  const lastYear = yearBefore(purchases.slice(0, -1), latest.date);
  const bars = purchases.slice(-barsShown);
  const highest = Math.max(...bars.map((purchase) => purchase.cents));
  const yearly = rhythms[rhythm].perYear === 1;
  const newestFirst = purchases.map((purchase, i) => ({ ...purchase, change: i ? purchase.cents - purchases[i - 1].cents : 0 })).reverse();
  return (
    <section className="nl-panel">
      <h2>What you’ve paid</h2>
      {bars.length > 1 ? (
        <>
          <ol className="nl-subs-chart" aria-label={`The last ${bars.length} charges. The list below has every amount.`}>
            {bars.map((purchase) => (
              <li
                key={purchase.id}
                data-mark={purchase.id === latest.id ? "latest" : purchase.id === lastYear?.id ? "last-year" : undefined}
              >
                <span className="nl-subs-value">{dollars(purchase.cents)}</span>
                <span className="nl-subs-bar"><span style={{ height: `${(purchase.cents / highest) * 100}%` }} /></span>
                <span className="nl-subs-when">{yearly ? purchase.date.slice(0, 4) : shortDate(purchase.date).split(" ")[0]}</span>
              </li>
            ))}
          </ol>
          {lastYear && !yearly && (
            <p className="nl-subs-help">
              {shortDate(latest.date)}: {dollars(latest.cents)}. Same time last year: {dollars(lastYear.cents)}.
            </p>
          )}
        </>
      ) : (
        <p>Only one charge so far. If the next one costs more, we’ll tell you.</p>
      )}
      <ul className="nl-subs-payments">
        {(all ? newestFirst : newestFirst.slice(0, rowsShown)).map(({ id, date, cents, change }) => (
          <li key={id}>
            <span>{fullDate(date)}</span>
            <small>{change ? `${change > 0 ? "+" : "−"}${dollars(Math.abs(change))}` : ""}</small>
            <strong>{dollars(cents)}</strong>
          </li>
        ))}
      </ul>
      <div className="nl-subs-actions">
        {newestFirst.length > rowsShown && (
          <button type="button" className="nl-secondary" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${newestFirst.length}`}
          </button>
        )}
        <Link className="nl-secondary" href={`/new/transactions?q=${encodeURIComponent(name)}`}>See transactions <ArrowRight size={16} /></Link>
      </div>
    </section>
  );
}

function OwnAlerts({ charge }: { charge: RecurringCharge }) {
  const { settings, own, saveOwn } = useSubscriptions();
  const mine = own.get(charge.key);
  const upcoming = wantsUpcoming(charge, settings, mine);
  const rows: { type: AlertType; label: string; on: boolean; off?: string }[] = [
    {
      type: "upcoming",
      label: "Before it’s due",
      on: upcoming,
      off: settings.upcoming ? "Off because it’s small and rarely changes" : undefined,
    },
    // A bill that changes every time can't "go up" by a little. Only a big jump means something.
    ...(charge.price === "fixed" ? [{ type: "increased" as const, label: "When the price goes up", on: wants("increased", settings, mine) }] : []),
    { type: "unusual", label: "When it’s much higher than usual", on: wants("unusual", settings, mine) },
  ];
  return (
    <section className="nl-panel">
      <h2>Tell me</h2>
      {rows.map(({ type, label, on, off }) => (
        <SwitchRow
          key={type}
          label={label}
          help={mine?.[type] !== undefined ? "Just for this one" : on ? "Your usual setting" : (off ?? "Off in your usual settings")}
          checked={on}
          save={(next) => saveOwn(charge.key, type, next)}
        />
      ))}
      <div className="nl-subs-actions">
        {mine && <SaveButton save={() => saveOwn(charge.key)}>Use my usual settings</SaveButton>}
        <Link className="nl-subs-link" href="/new/subscriptions/alerts">Change my usual settings</Link>
      </div>
    </section>
  );
}

function Why({ charge }: { charge: RecurringCharge }) {
  const { choose, hidden } = useSubscriptions();
  const { canEdit } = useBudget();
  const router = useRouter();
  const isHidden = hidden.some((item) => item.key === charge.key);
  return (
    <section className="nl-panel">
      <h2>Why it’s here</h2>
      <p>{charge.because}</p>
      {canEdit && !isHidden && charge.status !== "unsure" && <p>Not a {charge.kind}? Hide it and it won’t come back.</p>}
      {canEdit && isHidden && <SaveButton save={() => choose(charge.key, null)}>Show it again</SaveButton>}
      {canEdit && !isHidden && charge.status !== "unsure" && (
        <SaveButton
          save={() => choose(charge.key, "hide")}
          done={() => {
            toast.success(`${charge.name} is hidden. You’ll find it at the bottom of the page.`);
            router.push("/new/subscriptions");
          }}
        >
          Hide it
        </SaveButton>
      )}
    </section>
  );
}
