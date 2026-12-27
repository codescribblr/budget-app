"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Switch } from "@/components/ui/switch";
import { rhythms } from "@/lib/recurring-charges/schedule";
import type { RecurringCharge } from "@/lib/recurring-charges/types";
import { aboutDollars, dollars, howSoon, shortDate, yearlyCents } from "@/lib/recurring-charges/words";
import { useSaving } from "./data";

export const chargeLink = (charge: RecurringCharge) => `/new/subscriptions/${encodeURIComponent(charge.key)}`;

export const expected = ({ price, expectedCents }: RecurringCharge) =>
  price === "varies" ? aboutDollars(expectedCents) : dollars(expectedCents);
/** What a year of it costs, or nothing when it's already a yearly charge. */
export const aYear = (charge: RecurringCharge) =>
  rhythms[charge.rhythm].perYear === 1 ? "" : `${(charge.price === "varies" ? aboutDollars : dollars)(yearlyCents(charge))} a year`;

/** STUB: the shared merchant directory has logos for many of these. */
export const Tile = ({ name }: { name: string }) => (
  <span className="nl-subs-tile" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
);

/** A phone shows the date under the amount. A wider screen has room for a year's cost too. */
export function ChargeRow({ charge, today, tag }: { charge: RecurringCharge; today: string; tag?: string }) {
  const { nextDate, purchases } = charge;
  const due = nextDate
    ? { date: nextDate < today ? "Due any day" : `Due ${shortDate(nextDate)}`, note: howSoon(nextDate, today) }
    : { date: `Last ${shortDate(purchases.at(-1)!.date)}`, note: "" };
  return (
    <li>
      <Link className="nl-subs-row" href={chargeLink(charge)}>
        <Tile name={charge.name} />
        <span className="nl-subs-name">
          <strong>{charge.name} {tag && <span className="nl-subs-tag">{tag}</span>}</strong>
          <small>{[rhythms[charge.rhythm].label, charge.envelope].filter(Boolean).join(" · ")}</small>
        </span>
        <span className="nl-subs-due">{due.date}<small>{due.note}</small></span>
        <span className="nl-subs-amount">
          <strong>{expected(charge)}</strong>
          <small className="nl-subs-year">{aYear(charge)}</small>
          <small className="nl-subs-due-phone">{due.date}</small>
        </span>
      </Link>
    </li>
  );
}

export function SaveButton({ save, done, className = "nl-secondary", busy = "Saving…", children }: {
  save: () => Promise<void>;
  done?: () => void;
  className?: string;
  busy?: string;
  children: ReactNode;
}) {
  const [saving, run] = useSaving();
  return (
    <button type="button" className={className} disabled={saving} aria-busy={saving} onClick={() => void run(save, done)}>
      {saving ? busy : children}
    </button>
  );
}

/** Moves right away, and moves back if the save fails. */
export function SwitchRow({ label, help, checked, save, children }: {
  label: string;
  help?: ReactNode;
  checked: boolean;
  save: (checked: boolean) => Promise<void>;
  children?: ReactNode;
}) {
  const [saving, run] = useSaving();
  const [wanted, setWanted] = useState(checked);
  const shown = saving ? wanted : checked;
  return (
    <div className="nl-subs-switch">
      <label>
        <span>
          <strong>{label}</strong>
          {help && <small>{help}</small>}
        </span>
        <Switch
          checked={shown}
          aria-label={label}
          aria-busy={saving}
          onCheckedChange={(next) => {
            if (saving) return;
            setWanted(next);
            void run(() => save(next));
          }}
        />
      </label>
      {children}
    </div>
  );
}
