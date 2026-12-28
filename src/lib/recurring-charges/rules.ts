import { namesItself, personalPayment, readsLike, subscriptionWords } from "./merchants";
import { rhythms } from "./schedule";
import type { Choice, Decision, Kind, Stream } from "./types";

export interface RuleContext {
  choices: Map<string, Choice>;
}
type Rule = (stream: Stream, context: RuleContext) => Decision | null;

const latest = ({ purchases }: Stream) => purchases[purchases.length - 1];
const text = (stream: Stream) => `${latest(stream).merchant} ${latest(stream).description}`;
const often = (stream: Stream) => stream.rhythm === "weekly" || stream.rhythm === "every-2-weeks";
const timesPaid = ({ purchases, rhythm }: Stream) => {
  const often = rhythms[rhythm!].label.toLowerCase().replace(/^(week|month|year)ly$/, "once a $1");
  return `You’ve paid this ${purchases.length} times, about ${often}`;
};
/** Nobody has a $500-a-month subscription. That's a loan, rent or tuition. */
const kindOf = (stream: Stream): Kind => {
  const like = readsLike(latest(stream));
  if (like === "bill" || like === "subscription") return like;
  return stream.price === "varies" || latest(stream).cents >= 50_000 ? "bill" : "subscription";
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
      ? { answer: "yes", rule: "you-said", because: "You told us you pay this regularly.", kind: stream.fact?.kind ?? kindOf(stream) }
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
  function onSchedule(stream) {
    // Weekly habits, like a coffee, can cost the same every time too.
    if (!stream.rhythmSure || often(stream)) return null;
    const because = timesPaid(stream);
    const kind = kindOf(stream);
    const like = readsLike(latest(stream));
    if (like === "bill" || like === "subscription") return { answer: "yes", rule: "bill-words", because: `${because}.`, kind };
    return stream.price === "fixed"
      ? { answer: "yes", rule: "same-amount", because: `${because}, for the same amount.`, kind }
      : { answer: "yes", rule: "same-day", because: `${because}, on nearly the same day.`, kind };
  },
  function saysSo(stream) {
    const { description } = latest(stream);
    return namesItself.test(description) && !personalPayment.test(description)
      ? { answer: "yes", rule: "bill-words", because: `The bank’s text calls it a ${/MEMBER/i.test(description) ? "membership" : "subscription"}.`, kind: kindOf(stream) }
      : null;
  },
  function worthAsking(stream) {
    if (latest(stream).cents < 100) return null;
    const repeats = stream.rhythm && stream.purchases.length >= 2;
    // Every week for the same real money could be daycare. A coffee isn't worth asking about.
    if (repeats && often(stream) && (stream.price === "varies" || stream.purchases.length < 8 || stream.purchases[0].cents < 2_000))
      return null;
    return repeats || subscriptionWords.test(text(stream))
      ? { answer: "ask", rule: "maybe", because: "This might be something you pay regularly.", kind: kindOf(stream) }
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
