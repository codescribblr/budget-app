"use client";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BudgetRequestError } from "@/lib/budget-request";
import type { RetirementFacts } from "@/lib/retirement/facts";
import { checks, isRetired, levers, outlook, standpoints } from "@/lib/retirement/insights";
import type { RetirementPage } from "@/lib/retirement/page";
import { changedKeys, planSettings, type LifeEvent, type RetirementPlan } from "@/lib/retirement/plan";
import { changeWords, standingWords } from "@/lib/retirement/words";
import { budgetRequest, useBudget, useUnsavedChanges } from "../budget-context";
import { SaveBar } from "../common";
import { AlongTheWay } from "./along-the-way";
import { Answer } from "./answer";
import { Assumptions, AssumptionsDialog, FromYourBudget } from "./basis";
import { Checks } from "./checks";
import { Controls } from "./controls";
import { EventDialog } from "./event-dialog";
import { Levers } from "./levers";
import { SideBySide } from "./side-by-side";
import { YearByYear, type Pace } from "./year-by-year";

export type Change = (change: Partial<RetirementPlan>) => void;
/** Choices nobody would want to lose by leaving the page. A slider is easy to set again. */
const TYPED: (keyof RetirementPlan)[] = ["events", "growth", "growthLimit", "cashGrowth", "inflation", "raises", "tax", "gainsTax", "sellingCosts", "people", "healthInsurance", "throughAge", "socialSecurity", "socialSecurityAmount", "otherIncome", "leftoverSaved"];

/** The page works on a copy of the plan. Nothing is saved until they say so. */
export function Workspace({ page, facts, saved, onSaved, reload }: { page: RetirementPage; facts: RetirementFacts; saved: RetirementPlan; onSaved: (change: Partial<RetirementPage>) => void; reload: () => void }) {
  const { online } = useBudget();
  /** What they're trying, and the saved plan it started from. */
  const [draft, setDraft] = useState<{ changes: Partial<RetirementPlan>; from: string | null } | null>(null);
  const [saving, setSaving] = useState(false), [pace, setPace] = useState<Pace>("expected");
  const [dialog, setDialog] = useState<{ kind: "assumptions" } | { kind: "event"; event: LifeEvent | null } | null>(null);
  const plan = useMemo(() => ({ ...saved, ...draft?.changes }), [saved, draft]);
  const changed = changedKeys(saved, plan);
  const trying = changed.length > 0;
  const elsewhere = trying && draft!.from !== page.planRevision;
  useUnsavedChanges(!saving && changed.some((key) => TYPED.includes(key)));

  const change: Change = (next) => setDraft((before) => ({ changes: { ...before?.changes, ...next }, from: before?.from ?? page.planRevision }));
  const now = useMemo(() => outlook(facts, plan), [facts, plan]);
  const before = useMemo(() => (trying ? outlook(facts, saved) : null), [facts, saved, trying]);
  const ranked = useMemo(() => levers(facts, plan, now), [facts, plan, now]);
  const found = useMemo(() => checks(facts, plan, page.spending, now), [facts, plan, page.spending, now]);
  const stands = useMemo(() => standpoints(facts, plan, now), [facts, plan, now]);
  const openEvent = (event: LifeEvent | null) => setDialog({ kind: "event", event }), openAssumptions = () => setDialog({ kind: "assumptions" });

  async function save() {
    setSaving(true);
    try {
      const answer = await budgetRequest<{ settings: Record<string, unknown>; revision: string }>(
        "/api/new/retirement", { settings: planSettings(page.plan && saved, plan), expectedRevision: draft!.from, expectedUserId: page.userId }, "PATCH",
      );
      onSaved({ plan: answer.settings, planRevision: answer.revision });
      setDraft(null);
      toast.success("Your plan is saved.");
    } catch (error) {
      // The newer plan comes in with the next load, and the bar below asks which one to keep.
      if (error instanceof BudgetRequestError && error.code === "STALE_RECORD") return reload();
      toast.error(error instanceof TypeError ? "We couldn’t reach Jarback. Your changes are still here." : (error as Error).message);
    } finally { setSaving(false); }
  }

  return (
    <>
      <Answer facts={facts} plan={plan} now={now} before={before} found={found} change={change} open={openEvent} />
      <SideBySide found={stands} facts={facts} plan={plan} />
      <Checks found={found} facts={facts} plan={plan} change={change} open={openEvent} openAssumptions={openAssumptions} />
      <Controls facts={facts} plan={plan} saved={saved} projection={now.expected} change={change} />
      <YearByYear facts={facts} plan={plan} projection={now[pace]} pace={pace} setPace={setPace} />
      <AlongTheWay plan={plan} facts={facts} projection={now[pace]} pace={pace} change={change} open={openEvent} />
      <Levers found={ranked} plan={plan} retired={isRetired(facts, plan)} change={change} />
      <div className="nl-retire-basis">
        <FromYourBudget facts={facts} plan={plan} page={page} change={change} />
        <Assumptions plan={plan} facts={facts} open={openAssumptions} />
      </div>
      <p className="nl-footnote">This is an estimate to help you plan, not financial advice. It leaves out state taxes, help paying for health insurance, long-term care, and benefits a partner might get of their own. Everything is in today’s dollars.</p>
      {elsewhere ? (
        <section className="nl-savebar" role="alert">
          <div>
            <strong>Your saved plan changed somewhere else</strong>
            <p>Start again from that one, or keep what you’re trying and save it on top.</p>
          </div>
          <div className="nl-page-actions">
            <button type="button" className="nl-secondary" onClick={() => setDraft(null)}>Use the saved plan</button>
            <button type="button" className="nl-primary" onClick={() => setDraft({ changes: Object.fromEntries(changed.map((key) => [key, plan[key]])), from: page.planRevision })}>Keep trying mine</button>
          </div>
        </section>
      ) : trying && (
        <SaveBar
          title={now.earliest ? `${standingWords[now.standing]} if you ${isRetired(facts, plan) ? "stop now" : `retire at ${plan.retirementAge}`}` : standingWords[now.standing]} description={changed.every((key) => key === "settled") ? "You checked something off. Save your plan to keep it that way." : `You’re trying: ${list(changeWords(saved, plan))}. It isn’t saved yet.`} label="Save to my plan"
          save={save} discard={() => setDraft(null)} saving={saving} disabled={!online}
        />
      )}
      {dialog?.kind === "assumptions" && <AssumptionsDialog plan={plan} facts={facts} change={change} onClose={() => setDialog(null)} />}
      {dialog?.kind === "event" && <EventDialog event={dialog.event} plan={plan} facts={facts} change={change} onClose={() => setDialog(null)} />}
    </>
  );
}

const list = (parts: string[]) => new Intl.ListFormat("en-US").format(parts);
