import { billWords, subscriptionWords } from "./merchants";
import { rhythms } from "./schedule";
import type { Choice, Decision, Stream } from "./types";

export interface RuleContext {
  choices: Map<string, Choice>;
}
type Rule = (stream: Stream, context: RuleContext) => Decision | null;

const text = (stream: Stream) =>
  stream.purchases.map((p) => `${p.merchant} ${p.description}`).join(" ");
const often = (stream: Stream) => stream.rhythm === "weekly" || stream.rhythm === "every-2-weeks";
const timesPaid = ({ purchases, rhythm }: Stream) => {
  const often = rhythms[rhythm!].label.toLowerCase().replace(/^(week|month|year)ly$/, "once a $1");
  return `You’ve paid this ${purchases.length} times, about ${often}`;
};

/**
 * PLUG IN HERE: the rules, in order. The first one with an answer decides.
 * Answer "yes" or "no" only when it is certain. Anything that needs judgment
 * answers "ask", which sends it to the AI step (ai.ts) and never to an alert.
 */
export const rules: Rule[] = [
  function youSaid(stream, { choices }) {
    const choice = choices.get(stream.key);
    if (!choice) return null;
    return choice === "keep"
      ? { answer: "yes", rule: "you-said", because: "You told us you pay this regularly." }
      : { answer: "no", rule: "you-said", because: "You told us this isn’t one." };
  },
  function knownShop({ fact }) {
    return fact?.bills === "never"
      ? { answer: "no", rule: "known-shop", because: `${fact.name} is a shop.` }
      : null;
  },
  function knownBiller({ fact }) {
    return fact?.bills === "always"
      ? { answer: "yes", rule: "known-biller", because: `${fact.name} always bills on a schedule.`, kind: fact.kind }
      : null;
  },
  function wordsAndRhythm(stream) {
    if (!stream.rhythmSure || often(stream)) return null;
    const bill = billWords.test(text(stream));
    if (!bill && !subscriptionWords.test(text(stream))) return null;
    return { answer: "yes", rule: "bill-words", because: `${timesPaid(stream)}.`, kind: bill ? "bill" : "subscription" };
  },
  function sameAmountOnSchedule(stream) {
    // Weekly habits, like a coffee, can cost the same every time too.
    return stream.rhythmSure && stream.price === "fixed" && !often(stream)
      ? { answer: "yes", rule: "same-amount", because: `${timesPaid(stream)}, for the same amount.`, kind: "subscription" }
      : null;
  },
  function worthAsking(stream) {
    const repeats = stream.rhythm && stream.purchases.length >= 2 && !often(stream);
    const saysSo = subscriptionWords.test(text(stream));
    return repeats || saysSo
      ? { answer: "ask", rule: "maybe", because: "This might be something you pay regularly." }
      : null;
  },
];

export function decide(stream: Stream, context: RuleContext): Decision {
  for (const rule of rules) {
    const decision = rule(stream, context);
    if (decision) return decision;
  }
  return { answer: "no", rule: "nothing-repeats", because: "This doesn’t repeat." };
}
