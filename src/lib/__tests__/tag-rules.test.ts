import { describe, expect, it } from "vitest";
import { ruleMatches, ruleProblem, ruleWords, tagsByRule, type RuleSubject, type RuleType } from "../tag-rules";

const envelopes = [{ id: 7, name: "Dining Out" }, { id: 12, name: "Gas" }];
const coffee: RuleSubject = { description: "SQ *BLUE BOTTLE 0042", group: "Blue Bottle Coffee", total_amount: 15.99, envelopes: [envelopes[0]] };
const rule = (rule_type: RuleType, rule_value: string) => ({ rule_type, rule_value });
const matches = (type: RuleType, value: string, subject = coffee) => ruleMatches(rule(type, value), subject);

// The same answers as save_transaction_command_without_category_evidence in migration 196.
describe("whether a rule matches", () => {
  it("looks for words anywhere in the description, whatever their case", () => {
    expect(matches("description", "blue bottle")).toBe(true);
    expect(matches("description", "coffee")).toBe(false);
  });
  it("looks at the budget's own name for the store, and at the description when there is none", () => {
    expect(matches("merchant", "COFFEE")).toBe(true);
    expect(matches("merchant", "0042")).toBe(false);
    expect(matches("merchant", "0042", { ...coffee, group: null })).toBe(true);
  });
  it("finds an envelope by number or by part of its name", () => {
    expect(matches("category", "7")).toBe(true);
    expect(matches("category", "dining")).toBe(true);
    expect(matches("category", "12")).toBe(false);
  });
  it("wants the exact amount, with nothing a whole cent away", () => {
    expect(matches("amount", "15.99")).toBe(true);
    expect(matches("amount", "16")).toBe(false);
    expect(matches("amount", "15.98")).toBe(false);
    expect(matches("amount", "about 16")).toBe(false);
  });
  it("adds each tag once, and none from a paused rule", () => {
    const rules = [
      { ...rule("merchant", "blue"), tag_id: 1, is_active: true },
      { ...rule("category", "7"), tag_id: 1, is_active: true },
      { ...rule("description", "bottle"), tag_id: 2, is_active: true },
      { ...rule("description", "bottle"), tag_id: 3, is_active: false },
    ];
    expect(tagsByRule(rules, coffee)).toEqual([1, 2]);
  });
});

describe("a rule in words", () => {
  it("says what it looks for", () => {
    expect(ruleWords(rule("merchant", "Blue"), envelopes)).toEqual({ when: "the store’s name has", what: "“Blue”" });
    expect(ruleWords(rule("category", "7"), envelopes)).toEqual({ when: "the envelope is", what: "Dining Out" });
    expect(ruleWords(rule("category", "din"), envelopes)).toEqual({ when: "the envelope’s name has", what: "“din”" });
    expect(ruleWords(rule("amount", "1500"), envelopes)).toEqual({ when: "the total is exactly", what: "$1,500.00" });
  });
  it("says why a rule can't work", () => {
    expect(ruleProblem(rule("category", "99"), envelopes)).toMatch(/envelope was deleted/);
    expect(ruleProblem(rule("amount", "ten"), envelopes)).toMatch(/isn’t an amount/);
    for (const fine of [rule("category", "7"), rule("category", "gas"), rule("amount", "10"), rule("merchant", "99")]) expect(ruleProblem(fine, envelopes)).toBeNull();
  });
});
