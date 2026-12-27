"use client";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import type { AlertSettings, OwnSettings } from "@/lib/recurring-charges/types";
import { useBudget } from "../budget-context";
import { PageHeading } from "../common";
import { NativeSelect } from "../native-select";
import { useSaving, useSubscriptions } from "./data";
import { chargeLink, SaveButton, SwitchRow } from "./parts";

const daysBefore = { 1: "The day before", 3: "3 days before", 5: "5 days before", 7: "A week before" };
const upcomingFor: Record<AlertSettings["upcomingFor"], string> = {
  useful: "All but small ones that never change",
  all: "Every subscription and bill",
};

export function SubscriptionAlerts() {
  const { settings, saveSettings } = useSubscriptions();
  const set = (name: keyof AlertSettings) => ({
    checked: settings[name] as boolean,
    save: (value: boolean) => saveSettings({ [name]: value }),
  });
  return (
    <>
      <Link className="nl-subs-back" href="/new/subscriptions"><ArrowLeft size={16} /> Subscriptions & bills</Link>
      <PageHeading eyebrow="Just for you" title="Alerts" description="Everyone in this budget picks their own. You’ll get one message a day at most, however many things there are." />
      <div className="nl-two-column">
        <div className="nl-subs-stack">
          <section className="nl-panel">
            <h2>What to tell me</h2>
            <SwitchRow label="Something is due soon" help={<Sample>Lakeside Water District is due in 3 days. About $64.</Sample>} {...set("upcoming")}>
              {settings.upcoming && (
                <div className="nl-subs-choices">
                  <Pick label="When" value={String(settings.daysBefore)} options={daysBefore} save={(value) => saveSettings({ daysBefore: Number(value) })} />
                  <Pick label="Which ones" value={settings.upcomingFor} options={upcomingFor} save={(value) => saveSettings({ upcomingFor: value as AlertSettings["upcomingFor"] })} />
                  <p className="nl-subs-help">Yearly ones like a Costco membership always come two weeks ahead, so there’s time to cancel.</p>
                </div>
              )}
            </SwitchRow>
            <SwitchRow label="A price went up" help={<Sample>Netflix went up $2.00. Now $17.99 a month.</Sample>} {...set("increased")} />
            <SwitchRow label="A bill is much higher than usual" help={<Sample>Riverbend Electric was higher than usual. $75.20 more than last December.</Sample>} {...set("unusual")} />
          </section>
          <Exceptions />
        </div>
        <aside className="nl-subs-stack">
          <section className="nl-panel">
            <h2>Where to tell me</h2>
            <SwitchRow label="Email" {...set("email")} />
            <SwitchRow label="Phone and browser" {...set("push")} />
            <p className="nl-subs-help">You’ll always see them under the bell at the top of the page too.</p>
          </section>
          <GoBack />
        </aside>
      </div>
    </>
  );
}

const Sample = ({ children }: { children: string }) => <>“{children}”</>;

function Pick({ label, value, options, save }: {
  label: string;
  value: string;
  options: Record<string, string>;
  save: (value: string) => Promise<void>;
}) {
  const [saving, run] = useSaving();
  return (
    <label>
      {label}
      <NativeSelect value={value} disabled={saving} aria-busy={saving} onChange={(event) => { const next = event.target.value; void run(() => save(next)); }}>
        {Object.entries(options).map(([option, words]) => <option key={option} value={option}>{words}</option>)}
      </NativeSelect>
    </label>
  );
}

const typeWords = { upcoming: "due soon", increased: "price went up", unusual: "much higher than usual" };
function inWords(own: OwnSettings) {
  const having = (wanted: boolean) => (Object.keys(typeWords) as (keyof OwnSettings)[]).filter((type) => own[type] === wanted).map((type) => typeWords[type]);
  return [having(true).length && `On: ${having(true).join(", ")}`, having(false).length && `Off: ${having(false).join(", ")}`].filter(Boolean).join(". ");
}
function Exceptions() {
  const { charges, own, saveOwn } = useSubscriptions();
  const different = charges.filter((charge) => own.has(charge.key));
  return (
    <section className="nl-panel">
      <h2>Different for some</h2>
      {different.length ? (
        <ul>
          {different.map((charge) => (
            <li key={charge.key} className="nl-subs-ask">
              <Link className="nl-subs-name" href={chargeLink(charge)}>
                <strong>{charge.name}</strong>
                <small>{inWords(own.get(charge.key)!)}</small>
              </Link>
              <SaveButton save={() => saveOwn(charge.key)}>Reset</SaveButton>
            </li>
          ))}
        </ul>
      ) : (
        <p>None yet. Open any subscription or bill to change its alerts without touching the rest.</p>
      )}
    </section>
  );
}

function GoBack() {
  const { oldItems, switchSystem: switchTo } = useSubscriptions();
  const { canEdit } = useBudget();
  if (!oldItems.length || !canEdit) return null;
  return (
    <section className="nl-panel">
      <h2>Prefer the old version?</h2>
      <p>Your old list is still there. Switching back turns these alerts off for everyone in this budget.</p>
      <SaveButton busy="Switching…" save={() => switchTo("old")} done={() => toast.success("You’re back on the old version.")}>Switch back</SaveButton>
    </section>
  );
}
