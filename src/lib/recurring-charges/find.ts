import type { MerchantAnswer } from "./ai";
import { usualAmount } from "./amounts";
import { payeeOf, type merchantFacts } from "./merchants";
import { decide } from "./rules";
import { addDays, daysBetween, rhythms, whatIsNext } from "./schedule";
import { findStreams } from "./streams";
import type { Choice, DateOnly, Decision, Purchase, RecurringCharge, Stream } from "./types";

export interface FindInput {
  purchases: Purchase[];
  /** What findStreams already made of those purchases, to save doing it twice. */
  streams?: Stream[];
  today: DateOnly;
  choices?: Map<string, Choice>;
  /** Saved AI answers. Finding never waits for one. */
  answers?: Map<string, MerchantAnswer>;
  facts?: typeof merchantFacts;
}

/** The whole search: group the charges, let the rules decide, then use a saved AI answer. */
export function findRecurringCharges(input: FindInput): RecurringCharge[] {
  const context = { choices: input.choices ?? new Map<string, Choice>() };
  const newest = new Map<string | null, DateOnly>();
  for (const { paidFrom, date } of input.purchases)
    if (date > (newest.get(paidFrom) ?? "")) newest.set(paidFrom, date);

  // A card with nothing on it for three months, while others have plenty, isn't waiting for an import.
  // One charge that never repeated gets half that.
  const latest = [...newest.values()].sort().pop() ?? input.today;
  const dataThrough = ({ purchases }: Stream) =>
    [newest.get(purchases[purchases.length - 1].paidFrom)!, addDays(latest, purchases.length > 1 ? -90 : -45)].sort()[1];

  const found = (input.streams ?? findStreams(input.purchases, input.facts)).flatMap((stream) => {
    const decision = withAnswer(stream, decide(stream, context), input.answers);
    if (decision.answer === "no") return [];
    const last = stream.purchases[stream.purchases.length - 1];
    const rhythm = stream.rhythm ?? onceSoFar(stream, input.today) ?? (decision.rule === "you-said" ? "monthly" : null);
    const next = rhythm ? whatIsNext(stream.purchases, rhythm, dataThrough(stream), input.today) : null;
    if (decision.rule !== "you-said") {
      // A guess that already stopped isn't worth a question, and a stopped charge is old news after six months.
      if (next?.stopped && (decision.answer === "ask" || daysBetween(next.nextDate, input.today) > 183)) return [];
      if (!next && daysBetween(last.date, input.today) > 400) return [];
    }
    return [toCharge({ ...stream, rhythm }, decision, next)];
  });
  // One of a company's plans ending isn't news while another is still going.
  const going = new Set(found.filter((charge) => charge.status === "active").map((charge) => charge.name));
  return found.filter((charge) => charge.status !== "stopped" || charge.rule === "you-said" || !going.has(charge.name));
}

/** One charge that says "subscription" and didn't come back within two months is probably yearly. */
const onceSoFar = ({ purchases, fact }: Stream, today: DateOnly) =>
  purchases.length === 1 && !fact && daysBetween(purchases[0].date, today) > 45 ? "yearly" : null;

function withAnswer(stream: Stream, decision: Decision, answers?: Map<string, MerchantAnswer>): Decision {
  const saved = decision.answer === "ask" ? answers?.get(stream.key) : undefined;
  if (!saved || saved.recurring === "unsure") return decision;
  return {
    answer: saved.recurring,
    rule: "ai",
    because: "This merchant usually bills on a schedule.",
    kind: saved.kind,
  };
}

function toCharge(
  { key, fact, purchases, rhythm, rhythmSure, price }: Stream,
  decision: Decision,
  next: ReturnType<typeof whatIsNext> | null,
): RecurringCharge {
  const last = purchases[purchases.length - 1];
  return {
    key,
    name: fact && fact.bills === "always" ? fact.name : payeeOf(last.description) ? `${last.merchant} (${payeeOf(last.description)})` : last.merchant,
    kind: decision.kind ?? fact?.kind ?? (price === "varies" ? "bill" : "subscription"),
    status: decision.answer === "ask" ? "unsure" : next?.stopped ? "stopped" : "active",
    // One charge from a merchant without a usual rhythm. Monthly is the most common.
    rhythm: rhythm ?? "monthly",
    rhythmSure,
    price,
    purchases,
    expectedCents:
      // A yearly bill follows last year's price, not the average of every year.
      price === "fixed" || !next || rhythms[rhythm!].perYear <= 2 ? last.cents : usualAmount(purchases, next.nextDate).cents,
    nextDate: next && !next.stopped ? next.nextDate : null,
    envelope: last.envelope,
    paidFrom: last.paidFrom,
    rule: decision.rule,
    because: decision.because,
  };
}
