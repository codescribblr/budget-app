"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Bell, CalendarClock, Sparkles, TrendingUp, TriangleAlert } from "lucide-react";
import type { Kind, RecurringCharge } from "@/lib/recurring-charges/types";
import { overview, sorts, type Change, type Sort } from "@/lib/recurring-charges/view";
import { aboutDollars, dollars, shortDate } from "@/lib/recurring-charges/words";
import { useBudget } from "../budget-context";
import { PageHeading, ReadOnlyNotice } from "../common";
import { NativeSelect } from "../native-select";
import { useSubscriptions } from "./data";
import { MoveOffer } from "./move-offer";
import { chargeLink, ChargeRow, SaveButton, Tile } from "./parts";

export function Subscriptions() {
  const { charges, hidden, system, today, hasTransactions } = useSubscriptions();
  if (system === "old") return <MoveOffer />;
  const view = overview(charges, today);
  return (
    <>
      <PageHeading
        eyebrow="Found for you"
        title="Subscriptions & bills"
        description="We find these in your transactions, so there’s nothing to set up or keep up with."
      >
        <Link className="nl-secondary" href="/new/subscriptions/alerts"><Bell size={16} /> Alerts</Link>
      </PageHeading>
      <ReadOnlyNotice />
      {!charges.length && !hidden.length ? (
        <Nothing hasTransactions={hasTransactions} />
      ) : (
        <>
          {!!view.changes.length && <Changes changes={view.changes} />}
          <div className="nl-stat-grid">
            <Total label="Subscriptions" yearly={view.yearlyCents.subscription} />
            <Total label="Bills" yearly={view.yearlyCents.bill} />
            <section className="nl-panel nl-subs-total">
              <p>Next 2 weeks</p>
              <span><strong>{aboutDollars(view.soonCents)}</strong><small>{view.soon.length} expected</small></span>
            </section>
          </div>
          <Everything view={view} />
          <NotSure unsure={view.unsure} />
          <Stopped stopped={view.stopped} />
          <Hidden hidden={hidden} />
        </>
      )}
    </>
  );
}

const Total = ({ label, yearly }: { label: string; yearly: number }) => (
  <section className="nl-panel nl-subs-total">
    <p>{label}</p>
    <span><strong>{aboutDollars(yearly / 12)} a month</strong><small>{aboutDollars(yearly)} a year</small></span>
  </section>
);

const changeIcons = { unusual: TriangleAlert, increased: TrendingUp, new: Sparkles, upcoming: CalendarClock };
function Changes({ changes }: { changes: Change[] }) {
  return (
    <section className="nl-subs-section">
      <h2>What changed</h2>
      <ul className="nl-subs-changes">
        {changes.map(({ charge, type, title, detail }) => {
          const Icon = changeIcons[type];
          return (
            <li key={charge.key}>
              <Link className="nl-subs-change" data-type={type} href={chargeLink(charge)}>
                <Icon size={18} aria-hidden="true" />
                <span><strong>{title}</strong><small>{detail}</small></span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const kinds: { kind: Kind | "all"; label: string }[] = [
  { kind: "all", label: "All" },
  { kind: "subscription", label: "Subscriptions" },
  { kind: "bill", label: "Bills" },
];
function Everything({ view: { active, soon, changes } }: { view: ReturnType<typeof overview> }) {
  const { today } = useSubscriptions();
  const [kind, setKind] = useState<Kind | "all">("all");
  const [sort, setSort] = useState<Sort>("next");
  const of = (wanted: Kind | "all") => active.filter((charge) => wanted === "all" || charge.kind === wanted);
  const shown = of(kind).sort(sorts[sort].compare);
  // Only the date order can be split into now and later.
  const groups = (
    sort === "next"
      ? [
          { title: "Next 2 weeks", charges: shown.filter((charge) => soon.includes(charge)) },
          { title: "Later", charges: shown.filter((charge) => !soon.includes(charge)) },
        ]
      : [{ title: "", charges: shown }]
  ).filter((group) => group.charges.length);
  const tags = { unusual: "Higher than usual", increased: "Went up", new: "New", upcoming: "" };
  const tagFor = (charge: RecurringCharge) => {
    const change = changes.find((item) => item.charge.key === charge.key);
    return change && tags[change.type];
  };
  return (
    <section className="nl-subs-section">
      <div className="nl-toolbar">
        <div className="nl-filters" role="group" aria-label="Show">
          {kinds.map((item) => (
            <button key={item.kind} type="button" className={kind === item.kind ? "active" : ""} aria-pressed={kind === item.kind} onClick={() => setKind(item.kind)}>
              {item.label} {of(item.kind).length}
            </button>
          ))}
        </div>
        <NativeSelect wrapperClassName="nl-subs-sort" aria-label="Sort by" value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
          {Object.entries(sorts).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
        </NativeSelect>
      </div>
      {groups.map(({ title, charges }) => (
        <div key={title} className="nl-subs-group">
          {title && <h2>{title}</h2>}
          <ul className="nl-list nl-subs-list">
            {charges.map((charge) => <ChargeRow key={charge.key} charge={charge} today={today} tag={tagFor(charge)} />)}
          </ul>
        </div>
      ))}
      {!shown.length && <p className="nl-subs-help">None of these right now.</p>}
    </section>
  );
}

function NotSure({ unsure }: { unsure: RecurringCharge[] }) {
  const { choose } = useSubscriptions();
  const { canEdit } = useBudget();
  if (!unsure.length) return null;
  return (
    <details className="nl-subs-more">
      <summary>Not sure about {unsure.length}</summary>
      <p>You can skip these. The next charge usually settles it.</p>
      <ul>
        {unsure.map((charge) => (
          <li key={charge.key} className="nl-subs-ask">
            <Tile name={charge.name} />
            <Link className="nl-subs-name" href={chargeLink(charge)}>
              <strong>{charge.name}</strong>
              <small>{dollars(charge.expectedCents)}, {charge.purchases.length} times. Last on {shortDate(charge.purchases.at(-1)!.date)}.</small>
            </Link>
            {canEdit && (
              <span className="nl-subs-actions">
                <SaveButton save={() => choose(charge.key, "keep")}>It repeats</SaveButton>
                <SaveButton save={() => choose(charge.key, "hide")}>It doesn’t</SaveButton>
              </span>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Stopped({ stopped }: { stopped: RecurringCharge[] }) {
  const { today } = useSubscriptions();
  if (!stopped.length) return null;
  return (
    <details className="nl-subs-more">
      <summary>{stopped.length} {stopped.length === 1 ? "looks" : "look"} stopped</summary>
      <p>The next charge never came. If one does, it goes back on your list by itself.</p>
      <ul>
        {stopped.map((charge) => (
          <ChargeRow key={charge.key} charge={charge} today={today} />
        ))}
      </ul>
    </details>
  );
}

function Hidden({ hidden }: { hidden: RecurringCharge[] }) {
  const { choose } = useSubscriptions();
  const { canEdit } = useBudget();
  if (!hidden.length) return null;
  return (
    <details className="nl-subs-more">
      <summary>{hidden.length} hidden by you</summary>
      <ul>
        {hidden.map((charge) => (
          <li key={charge.key} className="nl-subs-ask">
            <Tile name={charge.name} />
            <span className="nl-subs-name"><strong>{charge.name}</strong></span>
            {canEdit && <span className="nl-subs-actions"><SaveButton save={() => choose(charge.key, null)}>Show again</SaveButton></span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Nothing({ hasTransactions }: { hasTransactions: boolean }) {
  return (
    <section className="nl-panel nl-subs-nothing">
      <CalendarClock size={26} aria-hidden="true" />
      <h2>{hasTransactions ? "Nothing that repeats yet" : "This fills itself in"}</h2>
      <p>
        {hasTransactions
          ? "We look again every time new transactions come in. Well-known subscriptions show up after one charge. Other bills take two or three."
          : "Add your transactions and we’ll pick out the subscriptions and bills. One month is enough to get started."}
      </p>
      {!hasTransactions && <Link className="nl-primary" href="/new/imports">Add transactions <ArrowRight size={16} /></Link>}
    </section>
  );
}
