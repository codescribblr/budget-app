"use client";
import Link from "next/link";
import { Check, EyeOff, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { planMove, type OldItem } from "@/lib/recurring-charges/old-system";
import { overview } from "@/lib/recurring-charges/view";
import { useBudget } from "../budget-context";
import { PageHeading } from "../common";
import { useSubscriptions } from "./data";
import { SaveButton } from "./parts";

const names = (items: OldItem[]) =>
  new Intl.ListFormat("en-US").format(items.length > 4 ? [...items.slice(0, 3).map((item) => item.name), `${items.length - 3} more`] : items.map((item) => item.name));

/** Shown once, in place of the page, to a budget that has something in the old system. */
export function MoveOffer() {
  const { oldItems, charges, today, switchSystem: switchTo } = useSubscriptions();
  const { canEdit } = useBudget();
  const { comesOver, staysHidden, checkedAgain } = planMove(oldItems);
  const quiet = comesOver.filter((item) => !item.remind);
  const steps = [
    { icon: Check, items: comesOver, title: `${comesOver.length} you confirmed ${comesOver.length === 1 ? "comes" : "come"} with you`, more: quiet.length ? ` Reminders stay off for ${names(quiet)}.` : "" },
    { icon: EyeOff, items: staysHidden, title: `${staysHidden.length} you dismissed ${staysHidden.length === 1 ? "stays" : "stay"} hidden`, more: "" },
    { icon: RefreshCw, items: checkedAgain, title: `${checkedAgain.length} that stopped or you never confirmed ${checkedAgain.length === 1 ? "gets" : "get"} a fresh look`, more: "" },
  ];
  return (
    <>
      <PageHeading eyebrow="New" title="Recurring transactions, without the work" description="The new version finds your subscriptions and bills by itself and tells you when one goes up." />
      <section className="nl-panel nl-subs-move">
        <h2>We already found {overview(charges, today).active.length} in your transactions</h2>
        <p>Switch once and they’re all there. Here’s what happens to the ones you have now:</p>
        <ul>
          {steps.filter((step) => step.items.length).map(({ icon: Icon, title, items, more }) => (
            <li key={title}>
              <Icon size={18} aria-hidden="true" />
              <span><strong>{title}</strong><small>{names(items)}.{more}</small></span>
            </li>
          ))}
        </ul>
        <p>
          The old alerts turn off and the new ones turn on for everyone in this budget, so nobody gets both.
          Nothing is deleted, and you can switch back.
        </p>
        {canEdit ? (
          <div className="nl-subs-actions">
            <SaveButton className="nl-primary" busy="Switching…" save={() => switchTo("new")} done={() => toast.success("You’re all switched over.")}>Switch now</SaveButton>
            <Link className="nl-secondary" href="/new">Not now</Link>
          </div>
        ) : (
          <p className="nl-notice">An owner or editor of this budget can switch it.</p>
        )}
      </section>
    </>
  );
}
