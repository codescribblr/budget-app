"use client";
import { useState } from "react";
import { parseMoney } from "@/lib/new-look";
import type { PropertyUse, RetirementFacts } from "@/lib/retirement/facts";
import { eventProblem, fromToday, inToday, typed, type LifeEvent, type LifeEventType, type RetirementPlan } from "@/lib/retirement/plan";
import { besidesLiving, counts, livingAfter, project, rentalCosts, spendingChange } from "@/lib/retirement/project";
import { saleTerms } from "@/lib/retirement/sale";
import { about, eventNames, roughly } from "@/lib/retirement/words";
import { NativeSelect } from "../native-select";
import { SetupDialog } from "../setup-dialog";
import type { Change } from "./workspace";

const types: LifeEventType[] = ["liquidation", "windfall", "one_time_expense", "expense_change"];
const amounts: Record<Exclude<LifeEventType, "liquidation">, { label: string; placeholder: string }> = {
  windfall: { label: "How much, after tax?", placeholder: "25000" }, one_time_expense: { label: "How much?", placeholder: "25000" }, expense_change: { label: "Living costs a month", placeholder: "4000" },
};
const uses: Record<PropertyUse, string> = { home: "My home", rental: "A rental", other: "Something else" };
const money = (text: string) => (text.trim() ? parseMoney(text.replace(/[$,\s]/g, "")) : null);
const yearOf = (text: string) => (/^\d{4}$/.test(text.trim()) ? Number(text) : null);

/** Something that changes the plan from a certain year. Money is typed in today's dollars, whatever classic saved it in. */
export function EventDialog({ event, plan, facts, change, onClose }: { event: LifeEvent | null; plan: RetirementPlan; facts: RetirementFacts; change: Change; onClose: () => void }) {
  const others: RetirementPlan = { ...plan, events: plan.events.filter(({ id }) => id !== event?.id) };
  const [initial] = useState(() => {
    const sum = !event || event.type === "liquidation" ? null : event.type === "expense_change" ? livingAfter(facts, others, event) : typed(event) ?? inToday(event, plan, facts.year);
    return {
      type: event?.type ?? ("liquidation" as LifeEventType), year: String(event?.year ?? Math.max(facts.year, facts.birthYear + plan.retirementAge)), amount: sum === null ? "" : String(Math.round(sum)), name: event?.description ?? "",
      assetId: event?.assetId !== undefined ? String(event.assetId) : "", use: event?.use ?? "", paid: event?.paid !== undefined ? String(event.paid) : "", bought: event?.bought !== undefined ? String(event.bought) : "", costs: event?.costs !== undefined ? String(event.costs) : "",
    };
  });
  const [draft, setDraft] = useState(initial);
  const set = (next: Partial<typeof draft>) => setDraft((before) => ({ ...before, ...next }));
  const planned = others.events.flatMap(({ type, assetId }) => (type === "liquidation" && assetId !== undefined ? [assetId] : []));
  // Money that already counts doesn't need selling.
  const things = facts.holdings.filter((holding) => holding.id === event?.assetId || (holding.value > 0 && !planned.includes(holding.id) && !counts(holding, plan)));
  const last = facts.birthYear + plan.throughAge, year = yearOf(draft.year), amount = money(draft.amount), inRange = year !== null && year >= facts.year && year <= last;
  const selling = draft.type === "liquidation", thing = selling ? facts.holdings.find(({ id }) => String(id) === draft.assetId) : undefined;
  const use = (draft.use || thing?.use || "other") as PropertyUse;
  /** Nothing about the money changed, so what's saved stays as it was. */
  const same = event !== null && draft.type === event.type && draft.amount === initial.amount && draft.year === initial.year;
  const classic = event && !selling && same && typed(event) === null && event.year >= facts.year;

  const built = (when: number): LifeEvent => {
    const base = { id: event?.id ?? `event-${Date.now()}`, type: draft.type, year: when, ...(draft.name.trim() ? { description: draft.name.trim() } : {}) };
    if (selling) {
      const paid = money(draft.paid), bought = yearOf(draft.bought), costs = money(draft.costs);
      return { ...base, assetId: draft.assetId ? Number(draft.assetId) : undefined, ...(thing?.use ? { ...(use !== thing.use ? { use } : {}), ...(paid !== null ? { paid } : {}), ...(bought !== null ? { bought } : {}), ...(costs !== null ? { costs } : {}) } : {}) };
    }
    if (amount === null) return base;
    // They've seen what a change from classic leaves to live on, so from here on it means that.
    if (same) return { ...base, amount: event.amount, ...(draft.type === "expense_change" && typed(event) === null ? { today: amount, todayOf: event.amount } : event.today !== undefined ? { today: event.today, todayOf: event.todayOf } : {}) };
    if (draft.type === "expense_change") return { ...base, ...spendingChange(facts, others, amount, when) };
    const then = fromToday(amount, when, plan, facts.year);
    return { ...base, amount: then, today: amount, todayOf: then };
  };
  const sale = inRange && thing ? project(facts, { ...others, events: [...others.events, built(year)] }).points[year - facts.year].sales.find(({ assetId }) => assetId === thing.id) : undefined;
  const terms = thing && saleTerms(thing, undefined, facts.year), share = thing && rentalCosts(facts, others).get(thing.id);
  const besides = draft.type === "expense_change" && inRange ? besidesLiving(facts, others, year) / 12 : 0, now = draft.type === "expense_change" && inRange ? project(facts, others).points[year - facts.year].costs.living / 12 : 0;

  async function save() {
    if (!inRange) throw new Error(`Choose a year from ${facts.year} to ${last}.`);
    if (!selling && (amount === null || amount < 0)) throw new Error("Enter an amount in today’s dollars.");
    for (const [text, says] of [[draft.paid, "what you paid"], [draft.costs, "what it costs a month"]] as const) if (selling && thing?.use && text.trim() && !((money(text) ?? -1) >= 0)) throw new Error(`Enter ${says}, or leave it blank.`);
    if (selling && thing?.use === "rental" && draft.bought.trim() && yearOf(draft.bought) === null) throw new Error("Enter the four-digit year you bought it, or leave it blank.");
    const next = built(year), problem = eventProblem(next);
    if (problem) throw new Error(problem);
    change({ events: event ? plan.events.map((other) => (other.id === event.id ? next : other)) : [...plan.events, next] });
  }
  return (
    <SetupDialog
      title={event ? "Change this" : "Add something along the way"} description="You’ll see what it does right away. It isn’t saved until you save your plan."
      dirty={JSON.stringify(draft) !== JSON.stringify(initial)} canEdit saveLabel={event ? "Update the estimate" : "Add to the estimate"} onSave={save} onClose={onClose} allowUnchanged
    >
      <label>What happens?
        <NativeSelect value={draft.type} onChange={(change) => set({ type: change.target.value as LifeEventType })}>
          {types.map((type) => <option key={type} value={type}>{eventNames[type]}</option>)}
        </NativeSelect>
      </label>
      {selling && (
        <label>What would you sell?
          <NativeSelect value={draft.assetId} onChange={(change) => set({ assetId: change.target.value, use: "", paid: "", bought: "", costs: "" })}>
            <option value="">Choose one</option>
            {things.map(({ id, name, value }) => <option key={id} value={id}>{name} ({roughly(value)} today)</option>)}
          </NativeSelect>
          {!things.length && <small>There’s nothing in your budget to sell. Add property or other assets first.</small>}
        </label>
      )}
      <div className="nl-setup-field-grid">
        <label>What year?
          <input value={draft.year} onChange={(change) => set({ year: change.target.value })} inputMode="numeric" maxLength={4} />
          <small>{year !== null && year >= facts.year ? `You’d be about ${year - facts.birthYear}.` : " "}</small>
        </label>
        {draft.type !== "liquidation" && (
          <label>{amounts[draft.type].label}
            <input value={draft.amount} onChange={(change) => set({ amount: change.target.value })} inputMode="decimal" placeholder={amounts[draft.type].placeholder} />
            <small>In today’s dollars.{draft.type !== "expense_change" && inRange && amount ? ` That’s about ${roughly(fromToday(amount, year, plan, facts.year))} in ${year} prices.` : ""}</small>
          </label>
        )}
        {thing?.use && (
          <label>What is it?
            <NativeSelect value={use} onChange={(change) => set({ use: change.target.value })}>{(Object.keys(uses) as PropertyUse[]).map((key) => <option key={key} value={key}>{uses[key]}</option>)}</NativeSelect>
            <small>{use === "home" ? "Most gain on a home you lived in isn’t taxed." : use === "rental" ? "What you’ve written off on a rental is taxed when you sell." : "The gain is taxed when you sell."}</small>
          </label>
        )}
        {thing?.use && (
          <label>What did you pay for it?
            <input value={draft.paid} onChange={(change) => set({ paid: change.target.value })} inputMode="decimal" placeholder={String(Math.round(terms!.paid!))} />
            <small>{draft.paid.trim() ? "With any big improvements you’ve made." : `Without it, we guess ${roughly(terms!.paid!)}. It decides how much tax you’d owe.`}</small>
          </label>
        )}
        {thing?.use && use === "rental" && (
          <label>What year did you buy it?
            <input value={draft.bought} onChange={(change) => set({ bought: change.target.value })} inputMode="numeric" maxLength={4} placeholder={String(terms!.bought)} />
            <small>{draft.bought.trim() ? "It decides how much you’ve written off." : `Without it, we guess ${terms!.bought}.`}</small>
          </label>
        )}
        {thing?.use && (
          <label>What does it cost you a month?
            <input value={draft.costs} onChange={(change) => set({ costs: change.target.value })} inputMode="decimal" placeholder={String(Math.round(share ?? 0))} />
            <small>Upkeep and such, without the loan payment. It stops when you sell.{share && !draft.costs.trim() ? ` We guess ${about(share)}, its share of your rental costs.` : ""}</small>
          </label>
        )}
      </div>
      {classic && <p className="nl-setup-help">It’s saved as {about(event.amount ?? 0)}{draft.type === "expense_change" ? " a year for everything" : ""} in {event.year} prices, which is about {about(inToday(event, plan, facts.year))} in today’s dollars.{draft.type === "expense_change" ? ` After loans and property costs, that leaves ${about(livingAfter(facts, others, event))} a month to live on.` : ""}</p>}
      {draft.type === "expense_change" && <p className="nl-setup-help">{now >= 1 ? `You’d live on ${about(now)} a month without this. ` : ""}{besides >= 1 && !classic ? `Loans and property costs come to about ${about(besides)} a month that year, and they’re added on top, with any health insurance.` : "Loans, property costs and any health insurance are added on top."}</p>}
      {sale && (
        <dl className="nl-retire-facts nl-retire-sale">
          <div><dt>It sells for about</dt><dd>{roughly(sale.price)}</dd></div>
          {sale.fees >= 50 && <div><dt>Selling costs ({plan.sellingCosts}%)</dt><dd>−{roughly(sale.fees)}</dd></div>}
          {sale.loan >= 50 && <div><dt>Pays off the loan</dt><dd>−{roughly(sale.loan)}</dd></div>}
          {sale.tax >= 50 && <div><dt>Tax</dt><dd>−{roughly(sale.tax)}</dd></div>}
          <div><dt>{sale.kept < 0 ? "You’d owe" : "You’d keep"}<small>In today’s dollars.</small></dt><dd><strong>{roughly(Math.abs(sale.kept))}</strong></dd></div>
        </dl>
      )}
      <label>Name (optional)
        <input value={draft.name} onChange={(change) => set({ name: change.target.value })} maxLength={80} placeholder={{ windfall: "Inheritance", one_time_expense: "Wedding", liquidation: "Move somewhere smaller", expense_change: "Move somewhere cheaper" }[draft.type]} />
      </label>
    </SetupDialog>
  );
}
