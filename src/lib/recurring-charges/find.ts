import type { MerchantAnswer } from "./ai";
import { usualAmount } from "./amounts";
import { merchantFacts } from "./merchants";
import { decide } from "./rules";
import { whatIsNext } from "./schedule";
import { findStreams } from "./streams";
import type { Choice, DateOnly, Decision, Purchase, RecurringCharge, Stream } from "./types";

export interface FindInput {
  purchases: Purchase[];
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

  return findStreams(input.purchases, input.facts).flatMap((stream) => {
    const decision = withAnswer(stream, decide(stream, context), input.answers);
    return decision.answer === "no" ? [] : [toCharge(stream, decision, newest, input.today)];
  });
}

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
  newest: Map<string | null, DateOnly>,
  today: DateOnly,
): RecurringCharge {
  const last = purchases[purchases.length - 1];
  const next = rhythm ? whatIsNext(purchases, rhythm, newest.get(last.paidFrom)!, today) : null;
  return {
    key,
    name: fact && fact.bills === "always" ? fact.name : last.merchant,
    kind: decision.kind ?? fact?.kind ?? (price === "varies" ? "bill" : "subscription"),
    status: decision.answer === "ask" ? "unsure" : next?.stopped ? "stopped" : "active",
    // One charge from a merchant without a usual rhythm. Monthly is the most common.
    rhythm: rhythm ?? "monthly",
    rhythmSure,
    price,
    purchases,
    expectedCents:
      price === "fixed" || !next ? last.cents : usualAmount(purchases, next.nextDate).cents,
    nextDate: next && !next.stopped ? next.nextDate : null,
    envelope: last.envelope,
    paidFrom: last.paidFrom,
    rule: decision.rule,
    because: decision.because,
  };
}
