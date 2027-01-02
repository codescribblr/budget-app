"use client";
import { useState } from "react";
import Link from "next/link";
import type { RetirementFacts } from "@/lib/retirement/facts";
import type { Check, Moves, Named } from "@/lib/retirement/insights";
import type { LifeEvent, RetirementPlan } from "@/lib/retirement/plan";
import { about, ageRange, movesWords, names, roughly } from "@/lib/retirement/words";
import { RecordLink } from "./record-link";
import type { Change } from "./workspace";

const SHOWN = 3;
/** Folding away a single one saves nothing. */
const folds = (count: number) => count > SHOWN + 1;
/** To the one it's about, or to the list when there are more. */
function FixLink({ kind, items, children }: { kind: "loans" | "investments"; items: Named[]; children: React.ReactNode }) {
  return items.length === 1 ? <RecordLink kind={kind} record={items[0]}>{children}</RecordLink> : <Link href={`/new/${kind}`}>{children}</Link>;
}
const is = (items: unknown[], one = "is", many = "are") => (items.length === 1 ? one : many);

interface Words { title: string; text: string; fix?: React.ReactNode; /** How to say there's nothing to fix. */ fine?: string }

/** What would make the estimate better, most important first. Nothing here is hidden, only folded. */
export function Checks({ found, facts, plan, change, open, openAssumptions }: { found: Check[]; facts: RetirementFacts; plan: RetirementPlan; change: Change; open: (event: LifeEvent | null) => void; openAssumptions: () => void }) {
  const [all, setAll] = useState(false);
  if (!found.length) return null;
  const button = (label: string, act: () => void) => <button type="button" className="nl-secondary" onClick={act}>{label}</button>;
  const effect = (moves: Moves, doing: string) => { const says = movesWords(moves); return says ? ` ${doing} moves your earliest age ${says}.` : ""; };
  const words = (check: Check): Words => {
    switch (check.id) {
      case "no-savings": return { title: "No retirement savings yet", text: "You don’t have any recorded, so this only counts cash and what you’ll save from now on.", fix: <Link href="/new/investments">Add your accounts</Link> };
      case "no-pay": return { title: "Social Security counts as $0", text: "There’s no pay in your budget to estimate it from. Your statement at ssa.gov has the real number.", fix: button("Enter my benefit", openAssumptions) };
      case "still-working": return { title: "Are you still working?", text: `This counts you as retired, but your budget still has ${about(check.amount)} a month in pay. If you’re still working, set when you plan to stop.`, fix: button("I’m still working", () => change({ retirementAge: facts.year - facts.birthYear + 1 })) };
      case "no-payment": return { title: `${names(check.items)} ${is(check.items, "has", "have")} no payment recorded`, text: `So ${is(check.items, "it isn’t", "they aren’t")} in your costs yet.`, fix: <FixLink kind="loans" items={check.items}>Add the payment</FixLink> };
      case "spending-drop": {
        const { event, before, after, total, others, counting } = check, range = counting && ageRange({ earliest: counting }, facts.year - facts.birthYear);
        return {
          title: `What would you live on from ${event.year}?`,
          text: `${event.description?.trim() ? `“${event.description.trim()}”` : "A change you saved"} has you spending ${about(event.amount ?? 0)} a year from then. That’s about ${about(total)} in today’s dollars, and ${others >= 1 ? `${facts.rentalPlan ? "loans and property in all your budgets" : "loans and property"} take ${about(others)} of it. It` : "it"} leaves ${about(after)} a month to live on, instead of ${about(before)}, so we haven’t counted it.${range ? ` If it’s right, you could retire ${range.title.charAt(0).toLowerCase()}${range.title.slice(1)}.` : ""}`,
          fix: button("Set the amount", () => open(event)), fine: "It’s right, count it",
        };
      }
      case "spending": return {
        title: `You spend ${check.actual > check.planned ? "more" : "less"} than your envelopes plan`,
        text: `They plan ${about(check.planned)} a month${facts.rentalPlan ? ", without your rentals" : ""}. Over the last ${check.months} months you’ve spent about ${about(check.actual)} a month, one-time costs included.${effect(check.moves, "Counting what you really spend")}`, fix: button("Use what I spend", () => change({ spending: Math.round(check.spending) })),
      };
      case "paid": return {
        title: `What did you pay for ${names(check.items)}?`, text: `It decides how much tax you’d owe when you sell. We guessed ${new Intl.ListFormat("en-US").format(check.items.map(({ name, paid }) => (check.items.length === 1 ? roughly(paid) : `${roughly(paid)} for ${name}`)))}.`,
        fix: button(check.items.length === 1 ? "Enter it" : `Enter ${check.items[0].name}`, () => open(check.items[0].event)), fine: `The ${is(check.items, "guess is", "guesses are")} fine`,
      };
      case "home-sale": return { title: `Where would you live after selling ${check.name}?`, text: "It looks like your home. If you’d rent or buy another one, add what that costs.", fix: button("Add it", () => open(null)), fine: "It’s covered" };
      case "left-out": {
        const locked = check.items.filter(({ why }) => why === "locked"), theirs = check.items.filter(({ why }) => why === "others");
        const why = [locked.length ? `${names(locked)} ${is(locked)} marked as hard to turn into cash` : "", theirs.length ? `${names(theirs)} ${is(theirs, "looks", "look")} like ${is(theirs, "it’s", "they’re")} for somebody else` : ""].filter(Boolean).join(", and ");
        return {
          title: `${roughly(check.items.reduce((sum, { value }) => sum + value, 0))} isn’t counted`, text: `${why}, so we left ${is(check.items, "it", "them")} out of the money you’d live on.${effect(check.moves, `Counting ${is(check.items, "it", "them")}`)}`,
          fix: button(`Count ${is(check.items, "it", "them")}`, () => change({ included: [...plan.included, ...check.items.map(({ id }) => id)] })), fine: `Leave ${is(check.items, "it", "them")} out`,
        };
      }
      case "growth": return {
        title: `We count on ${check.limit}% growth a year at most`, text: `${new Intl.ListFormat("en-US").format(check.items.map(({ name, growth }) => `${name} (${growth}%)`))} ${is(check.items)} set to grow faster. Long-run forecasts for a mix of stocks and bonds are around 7%.${effect(check.moves, "Using your rates")}`,
        fix: button(is(check.items, "Use my rate", "Use my rates"), () => change({ growthLimit: 15 })), fine: `${check.limit}% is fine`,
      };
      case "over-budget": return { title: "Your budget plans more than comes in", text: `It’s ${about(check.amount)} a month over. This assumes your bills are covered until you retire.`, fix: <Link href="/new/budget">Review envelopes</Link> };
      case "no-growth": return { title: `${names(check.items)} ${is(check.items, "has", "have")} no growth rate`, text: `So ${is(check.items, "it uses", "they use")} your general ${plan.growth}% a year.`, fix: <FixLink kind="investments" items={check.items}>Set a rate</FixLink> };
      case "by-name": return { title: `${names(check.items)} ${is(check.items, "looks", "look")} like pre-tax savings`, text: `So money coming out of ${is(check.items, "it", "them")} is taxed.`, fix: <FixLink kind="investments" items={check.items}>Check {is(check.items, "it", "them")}</FixLink> };
      case "insurance": return { title: "You’d need your own health insurance", text: `Until Medicare at 65, we’ve counted about ${about(check.monthly)} a month to start, for ${check.people === 1 ? "one person" : "two people"}, without any help paying for it. It rises with age.`, fix: button("Change it", openAssumptions), fine: "That’s about right" };
    }
  };
  const shown = all || !folds(found.length) ? found : found.slice(0, SHOWN);
  return (
    <section className="nl-panel nl-retire-checks" aria-labelledby="retire-checks-title">
      <h2 id="retire-checks-title">Worth a look</h2>
      <p>These could change your answer, biggest first.</p>
      <ul>
        {shown.map((check) => {
          const { title, text, fix, fine } = words(check);
          return (
            <li key={"event" in check ? `${check.id}-${check.event.id}` : check.id}>
              <div><strong>{title}</strong><p>{text}</p></div>
              <div className="nl-retire-check-actions">
                {fix}
                {fine && "settles" in check && <button type="button" className="nl-retire-link" onClick={() => change({ settled: [...plan.settled, check.settles] })}>{fine}</button>}
              </div>
            </li>
          );
        })}
      </ul>
      {folds(found.length) && <button type="button" className="nl-retire-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${found.length - SHOWN} more`}</button>}
    </section>
  );
}
