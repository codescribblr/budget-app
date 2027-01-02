import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { budgetSaving, budgetSpending, type RetirementFacts } from "@/lib/retirement/facts";
import { isRetired, MARKET_SWING, waysToClose, type Check, type Outlook, type Standing } from "@/lib/retirement/insights";
import type { LifeEvent, RetirementPlan } from "@/lib/retirement/plan";
import { currentAge } from "@/lib/retirement/project";
import { about, ageRange, names, ownedWords, standingDetail, standingWords } from "@/lib/retirement/words";
import type { Change } from "./workspace";

const icons: Record<Standing, typeof CircleCheck> = { "on-track": CircleCheck, tight: TriangleAlert, short: CircleAlert };

/** The first thing on the page: when they could retire, what that depends on, and whether the age they picked works. */
export function Answer({ facts, plan, now, before, found, change, open }: { facts: RetirementFacts; plan: RetirementPlan; now: Outlook; before: Outlook | null; found: Check[]; change: Change; open: (event: LifeEvent) => void }) {
  const age = currentAge(facts), range = ageRange(now, age), was = before && ageRange(before, age);
  const Icon = icons[now.standing];
  /** The age that holds up in both cases, or the only one there is. */
  const goal = now.earliest && (now.earliest.cautious ?? now.earliest.expected);
  const start = now.expected.points.find(({ retired }) => retired);
  const drop = found.find((check) => check.id === "spending-drop"), without = drop?.without && ageRange({ earliest: drop.without }, age);
  return (
    <section className="nl-retire-answer" aria-labelledby="retire-answer-title">
      {range && (
        <div className="nl-retire-range">
          <p className="nl-eyebrow" id="retire-answer-title">You could retire</p>
          <p className="nl-retire-headline" aria-live="polite">{range.title}</p>
          <p>{range.detail}</p>
          {drop && without && (
            <p className="nl-retire-depends">
              <TriangleAlert size={16} aria-hidden="true" />
              <span>That counts on your living costs dropping from {about(drop.before)} to {about(drop.after)} a month in {drop.event.year}. Without that, it’s {lower(without.title)}. <button type="button" className="nl-retire-link" onClick={() => open(drop.event)}>Change it</button></span>
            </p>
          )}
          {goal !== null && goal !== plan.retirementAge && goal > age && <div><button type="button" className="nl-secondary" onClick={() => change({ retirementAge: goal })}>See retiring at {goal}</button></div>}
          {was && was.title !== range.title && <p className="nl-retire-was">Before your changes: {lower(was.title)}.</p>}
        </div>
      )}
      <div className="nl-retire-standing" data-standing={now.standing}>
        <p className="nl-eyebrow" id={range ? undefined : "retire-answer-title"}>{!range ? "Will your money last?" : isRetired(facts, plan) ? "If you stop now" : `If you retire at ${plan.retirementAge}`}</p>
        <p className="nl-retire-badge" aria-live="polite"><Icon size={20} aria-hidden="true" /> {standingWords[now.standing]}</p>
        <p>{standingDetail(now, plan)}</p>
        {range && start && <p>{ownedWords(start.own)}</p>}
        {now.standing !== "on-track" && <Gap facts={facts} plan={plan} standing={now.standing} change={change} />}
      </div>
    </section>
  );
}
const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/** The smallest single change that would do it, each one a click away. */
function Gap({ facts, plan, standing, change }: { facts: RetirementFacts; plan: RetirementPlan; standing: Standing; change: Change }) {
  const { later, save, spend, sell } = waysToClose(facts, plan, standing === "tight" ? -MARKET_SWING : 0);
  const saving = plan.saving ?? budgetSaving(facts, plan.leftoverSaved), spending = plan.spending ?? budgetSpending(facts);
  const ways: { label: string; change: Partial<RetirementPlan> }[] = [];
  const sales = sell && sell.sales.map(({ name, age }) => `${name} at ${age}`);
  if (later !== null && later > plan.retirementAge) ways.push({ label: `Retire at ${later}`, change: { retirementAge: later } });
  if (save !== null) ways.push({ label: `Save ${about(save)} more a month`, change: { saving: saving + save } });
  if (spend !== null) ways.push({ label: `Spend ${about(spend)} less a month${isRetired(facts, plan) ? "" : " then"}`, change: { spending: Math.max(0, spending - spend) } });
  if (sell && sell.runsOut === null) ways.push({ label: `Sell ${names(sales!.map((name) => ({ name })))}`, change: { events: sell.events } });
  return (
    <>
      {ways.length > 0 ? (
        <>
          <p className="nl-retire-gap-title">{ways.length > 1 ? "Any one of these" : "This"} would {standing === "tight" ? "get you through slower growth too" : "close the gap"}:</p>
          <div className="nl-retire-ways">{ways.map(({ label, change: next }) => <button type="button" className="nl-secondary" key={label} onClick={() => change(next)}>{label}</button>)}</div>
        </>
      ) : <p className="nl-retire-gap-title">No single change closes the gap. Try a few together below.</p>}
      {sell && sell.runsOut !== null && <p>Even selling {names(sales!.map((name) => ({ name })))} would only make it last until you’re about {sell.runsOut}. <button type="button" className="nl-retire-link" onClick={() => change({ events: sell.events })}>See that</button></p>}
    </>
  );
}
