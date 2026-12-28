"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { wants } from "@/lib/recurring-charges/alerts";
import type { AlertType } from "@/lib/recurring-charges/types";
import { dayAndDate, dollars, expected } from "@/lib/recurring-charges/words";
import { PageHeading } from "../common";
import { useSubscriptions } from "./data";
import { SwitchRow } from "./parts";

const all: Record<AlertType, { label: string; off: string }> = {
  upcoming: { label: "Weekly roundup", off: "It’s off. Turn on any you still want and you’ll get just those." },
  increased: { label: "When a price goes up", off: "Off, except for any you turn on." },
  unusual: { label: "When a bill is much higher than usual", off: "Off, except for any you turn on." },
};

/** Where an email's "Don't want this?" link lands: everything that was in it, with a switch for each. */
export function SubscriptionMessage() {
  const { charges, messages, own, saveOwn, saveSettings, settings } = useSubscriptions();
  const { message: id } = useParams<{ message: string }>();
  const message = messages.find((item) => String(item.id) === id);
  const items = (message?.alerts ?? []).flatMap((alert) => {
    const charge = charges.find(({ key }) => key === alert.chargeKey);
    return charge ? [{ alert, charge }] : [];
  });
  const sections = [
    { title: "In your roundup", items: items.filter(({ alert }) => alert.type === "upcoming") },
    { title: "Price changes", items: items.filter(({ alert }) => alert.type !== "upcoming") },
  ].filter((section) => section.items.length);
  const types = (Object.keys(all) as AlertType[]).filter((type) => items.some(({ alert }) => alert.type === type));
  return (
    <>
      <Link className="nl-subs-back" href="/new/subscriptions/alerts"><ArrowLeft size={16} /> Alerts</Link>
      {message && items.length ? (
        <>
          <PageHeading
            eyebrow="Just for you"
            title="Choose what you hear about"
            description={`This is everything we sent you on ${dayAndDate(message.day)}. Turn off what you don’t want next time.`}
          />
          <div className="nl-two-column">
            <div className="nl-subs-stack">
              {sections.map((section) => (
                <section className="nl-panel" key={section.title} aria-label={section.title}>
                  <h2>{section.title}</h2>
                  {section.items.map(({ alert, charge }) => (
                    <SwitchRow
                      key={`${alert.type} ${charge.key}`}
                      label={charge.name}
                      help={[`${alert.type === "upcoming" ? expected(charge, alert.cents) : dollars(alert.cents)} on ${dayAndDate(alert.date)}`, charge.envelope].filter(Boolean).join(" · ")}
                      checked={wants(alert.type, settings, own.get(charge.key))}
                      save={(on) => saveOwn(charge.key, alert.type, on)}
                    />
                  ))}
                </section>
              ))}
            </div>
            <aside className="nl-subs-stack">
              <section className="nl-panel">
                <h2>Or turn off all of them</h2>
                {types.map((type) => (
                  <SwitchRow
                    key={type}
                    label={all[type].label}
                    help={settings[type] ? "For every subscription and bill" : all[type].off}
                    checked={settings[type]}
                    save={(on) => saveSettings({ [type]: on })}
                  />
                ))}
                <p className="nl-subs-help"><Link className="nl-subs-link" href="/new/subscriptions/alerts">See all your alert settings</Link></p>
              </section>
            </aside>
          </div>
        </>
      ) : (
        <section className="nl-panel">
          <h2>We can’t find that message</h2>
          <p>It may be from another budget, or what was in it has been hidden.</p>
          <Link className="nl-primary" href="/new/subscriptions/alerts">See your alert settings</Link>
        </section>
      )}
    </>
  );
}
