"use client";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BudgetRequestError } from "@/lib/budget-request";
import type { RetirementFacts } from "@/lib/retirement/facts";
import { checks, isRetired, levers, outlook, stages } from "@/lib/retirement/insights";
import type { RetirementPage } from "@/lib/retirement/page";
import { changedKeys, planSettings, type LifeEvent, type RetirementPlan } from "@/lib/retirement/plan";
import { currentAge } from "@/lib/retirement/project";
import { changeWords, standingWords } from "@/lib/retirement/words";
import { budgetRequest, useBudget, useUnsavedChanges } from "../budget-context";
import { SaveBar } from "../common";
import { AlongTheWay, EventDialog } from "./along-the-way";
import { Answer } from "./answer";
import { Assumptions, AssumptionsDialog, FromYourBudget } from "./basis";
import { Checks } from "./checks";
import { Controls } from "./controls";
import { Levers } from "./levers";
import { SavingsChart } from "./savings-chart";
import { Stages } from "./stages";

export type Change = (change: Partial<RetirementPlan>) => void;
/** Choices nobody would want to lose by leaving the page. A slider is easy to set again. */
const TYPED: (keyof RetirementPlan)[] = ["events", "growth", "cashGrowth", "inflation", "raises", "tax", "throughAge", "socialSecurity", "socialSecurityAmount", "otherIncome", "leftoverSaved"];

/** The page works on a copy of the plan. Nothing is saved until they say so. */
export function Workspace({ page, facts, saved, onSaved, reload }: { page: RetirementPage; facts: RetirementFacts; saved: RetirementPlan; onSaved: (change: Partial<RetirementPage>) => void; reload: () => void }) {
  const { online } = useBudget();
  /** What they're trying, and the saved plan it started from. */
  const [draft, setDraft] = useState<{ changes: Partial<RetirementPlan>; from: string | null } | null>(null);
  const [saving, setSaving] = useState(false);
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
      <Answer facts={facts} plan={plan} now={now} before={before} change={change} />
      <Checks found={checks(facts, plan, page.spending)} facts={facts} plan={plan} change={change} openAssumptions={() => setDialog({ kind: "assumptions" })} />
      <div className="nl-retire-try">
        <Controls facts={facts} plan={plan} saved={saved} change={change} />
        <SavingsChart now={now} before={before} plan={plan} />
      </div>
      <Levers found={ranked} plan={plan} retired={isRetired(facts, plan)} change={change} />
      <Stages found={stages(now.expected)} age={currentAge(facts)} />
      <AlongTheWay plan={plan} facts={facts} change={change} open={(event) => setDialog({ kind: "event", event })} />
      <div className="nl-retire-basis">
        <FromYourBudget facts={facts} plan={plan} page={page} change={change} />
        <Assumptions plan={plan} facts={facts} open={() => setDialog({ kind: "assumptions" })} />
      </div>
      <p className="nl-footnote">This is an estimate to help you plan, not financial advice. It leaves out health costs before Medicare, taxes on investment gains, state rules, and benefits a partner might get of their own. Everything is in today’s dollars.</p>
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
          title={now.earliest ? `${standingWords[now.standing]} if you ${isRetired(facts, plan) ? "stop now" : `retire at ${plan.retirementAge}`}` : standingWords[now.standing]} description={`You’re trying: ${list(changeWords(saved, plan))}. It isn’t saved yet.`} label="Save to my plan"
          save={save} discard={() => setDraft(null)} saving={saving} disabled={!online}
        />
      )}
      {dialog?.kind === "assumptions" && <AssumptionsDialog plan={plan} facts={facts} change={change} onClose={() => setDialog(null)} />}
      {dialog?.kind === "event" && <EventDialog event={dialog.event} plan={plan} facts={facts} change={change} onClose={() => setDialog(null)} />}
    </>
  );
}

const list = (parts: string[]) => new Intl.ListFormat("en-US").format(parts);
