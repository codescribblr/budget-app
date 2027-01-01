import { money } from "./new-look";
import type { TagRule } from "./types";

export type RuleType = TagRule["rule_type"];
export type Rule = Pick<TagRule, "rule_type" | "rule_value">;

/** What a rule looks at. */
export interface RuleSubject {
  description: string;
  /** The budget's own name for the store, if it has one. */
  group: string | null;
  total_amount: number;
  envelopes: { id: number; name: string }[];
}

const isAmount = (value: string) => /^[+-]?\d+(\.\d+)?$/.test(value);

/**
 * Whether a rule adds its tag to a transaction. The database decides that for one added by hand, in
 * save_transaction_command_without_category_evidence (migration 196). Keep the two the same.
 */
export function ruleMatches({ rule_type, rule_value }: Rule, subject: RuleSubject): boolean {
  const wanted = rule_value.toLowerCase();
  switch (rule_type) {
    case "description":
      return subject.description.toLowerCase().includes(wanted);
    case "merchant":
      return (subject.group ?? subject.description).toLowerCase().includes(wanted);
    case "category":
      return subject.envelopes.some(({ id, name }) => String(id) === rule_value || name.toLowerCase().includes(wanted));
    case "amount":
      // Rounded, because 16 − 15.99 comes out a little under a cent here and exactly one in the database.
      return isAmount(rule_value) && Math.round(Math.abs(subject.total_amount - Number(rule_value)) * 1e6) < 1e4;
    default:
      return false;
  }
}

/** Every tag the running rules add to a transaction, once each. */
export const tagsByRule = (rules: (Rule & Pick<TagRule, "tag_id" | "is_active">)[], subject: RuleSubject) => [
  ...new Set(rules.filter((rule) => rule.is_active && ruleMatches(rule, subject)).map(({ tag_id }) => tag_id)),
];

/** The envelope a rule names. Classic saves its number. The API can also save part of its name. */
export const ruleEnvelope = (value: string, envelopes: { id: number; name: string }[]) => envelopes.find(({ id }) => String(id) === value);

/** Why a rule can never work, in words, or null when it can. */
export function ruleProblem({ rule_type, rule_value }: Rule, envelopes: { id: number; name: string }[]): string | null {
  if (rule_type === "amount" && !isAmount(rule_value)) return "This isn’t an amount, so nothing can match it.";
  if (rule_type === "category" && /^\d+$/.test(rule_value) && !envelopes.some(({ id, name }) => String(id) === rule_value || name.toLowerCase().includes(rule_value)))
    return "Its envelope was deleted, so nothing can match it.";
  return null;
}

/** A rule as the start of a sentence, like “the store’s name has” and “Starbucks”. */
export function ruleWords({ rule_type, rule_value }: Rule, envelopes: { id: number; name: string }[]): { when: string; what: string } {
  switch (rule_type) {
    case "merchant":
      return { when: "the store’s name has", what: `“${rule_value}”` };
    case "category": {
      const envelope = ruleEnvelope(rule_value, envelopes);
      if (envelope) return { when: "the envelope is", what: envelope.name };
      return /^\d+$/.test(rule_value) ? { when: "the envelope is", what: "one that was deleted" } : { when: "the envelope’s name has", what: `“${rule_value}”` };
    }
    case "amount":
      return { when: "the total is exactly", what: isAmount(rule_value) ? money(Number(rule_value)) : `“${rule_value}”` };
    default:
      return { when: "the description has", what: `“${rule_value}”` };
  }
}
