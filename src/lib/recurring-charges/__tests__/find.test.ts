import { describe, expect, it } from "vitest";
import { planQuestions, type MerchantAnswer } from "../ai";
import { findRecurringCharges } from "../find";
import { samplePurchases } from "../sample";
import { addDays, addMonths, dateAfter, findRhythm } from "../schedule";
import type { Purchase, RecurringCharge } from "../types";

const today = "2026-12-27";
let id = 0;
const buy = (merchant: string, date: string, dollars: number, extra: Partial<Purchase> = {}): Purchase => ({
  id: ++id, date, merchant, merchantKey: merchant.toLowerCase(), description: merchant.toUpperCase(),
  cents: Math.round(dollars * 100), envelope: null, paidFrom: "card", ...extra,
});
const monthly = (merchant: string, latest: string, amounts: number[], extra?: Partial<Purchase>) =>
  amounts.map((amount, i) => buy(merchant, addMonths(latest, -i), amount, extra)).reverse();
const find = (purchases: Purchase[], more = {}) => findRecurringCharges({ purchases, today, ...more });

describe("dates", () => {
  it("keeps the end of the month through short months", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(dateAfter(["2026-12-31", "2027-01-31", "2027-02-28"], "monthly")).toBe("2027-03-31");
  });
  it("returns to the usual day after a weekend delay", () => {
    expect(dateAfter(["2026-09-15", "2026-10-15", "2026-11-17"], "monthly")).toBe("2026-12-15");
    expect(dateAfter(["2026-08-31", "2026-09-30", "2026-10-31", "2026-12-01"], "monthly")).toBe("2026-12-31");
  });
  it("allows one missing month, and doesn't see a rhythm in random dates", () => {
    expect(findRhythm(["2026-04-03", "2026-05-03", "2026-06-03", "2026-07-03", "2026-09-03", "2026-10-03"])).toBe("monthly");
    expect(findRhythm(["2026-05-03", "2026-05-20", "2026-08-11", "2026-08-14"])).toBeNull();
  });
});

describe("finding recurring charges", () => {
  it("knows Netflix from one charge", () => {
    const [netflix] = find([buy("Netflix", "2026-12-10", 15.99)]);
    expect(netflix).toMatchObject({ name: "Netflix", status: "active", rhythm: "monthly", nextDate: "2027-01-10", price: "fixed" });
  });
  it("keeps one history through a price increase", () => {
    const found = find(monthly("Netflix", "2026-12-10", [17.99, 15.99, 15.99, 15.99]));
    expect(found).toHaveLength(1);
    expect(found[0].purchases).toHaveLength(4);
    expect(found[0].expectedCents).toBe(1799);
  });
  it("tells the Costco membership from Costco shopping", () => {
    const found = find([
      ...monthly("Costco", "2026-12-12", [184.22, 203.18, 176.4, 190.02], { description: "COSTCO WHSE #0123" }),
      buy("Costco", "2026-01-08", 65, { description: "COSTCO ANNUAL MEMBERSHIP" }),
    ]);
    expect(found.map((charge) => [charge.key, charge.rhythm, charge.nextDate])).toEqual([["costco-membership", "yearly", "2027-01-08"]]);
  });
  it("separates two subscriptions from the same company", () => {
    const found = find([
      ...monthly("Apple", "2026-12-05", [2.99, 2.99, 2.99], { description: "APPLE.COM/BILL" }),
      ...monthly("Apple", "2026-12-09", [10.99, 10.99, 10.99], { description: "APPLE.COM/BILL" }),
    ]);
    expect(found.map((charge) => charge.expectedCents).sort((a, b) => a - b)).toEqual([299, 1099]);
  });
  it("finds an unknown company that charges the same every month", () => {
    const [found] = find(monthly("Cedar Lawn Care", "2026-12-04", [55, 55, 55]));
    expect(found).toMatchObject({ status: "active", rule: "same-amount" });
  });
  it("never treats a favorite shop as a bill", () => {
    expect(find(monthly("Starbucks", "2026-12-20", [6.45, 6.45, 6.45, 6.45]))).toEqual([]);
  });
  it("isn't sure about two charges from a company it doesn't know", () => {
    const [found] = find(monthly("BrightNest Home", "2026-12-15", [39, 39]));
    expect(found.status).toBe("unsure");
  });
  it("lets the person overrule everything", () => {
    const purchases = monthly("Netflix", "2026-12-10", [15.99, 15.99]);
    expect(find(purchases, { choices: new Map([["netflix", "hide"]]) })).toEqual([]);
    const [kept] = find(monthly("BrightNest Home", "2026-12-15", [39, 39]), { choices: new Map([["merchant:brightnest home", "keep"]]) });
    expect(kept).toMatchObject({ status: "active", rule: "you-said" });
  });
  it("uses a saved AI answer only where the rules weren't sure", () => {
    const answers = new Map<string, MerchantAnswer>([
      ["merchant:brightnest home", { key: "merchant:brightnest home", recurring: "yes", kind: "subscription" }],
      ["netflix", { key: "netflix", recurring: "no" }],
    ]);
    const found = find([...monthly("BrightNest Home", "2026-12-15", [39, 39]), buy("Netflix", "2026-12-10", 15.99)], { answers });
    expect(found.map((charge) => [charge.name, charge.status, charge.rule]).sort()).toEqual([
      ["BrightNest Home", "active", "ai"],
      ["Netflix", "active", "known-biller"],
    ]);
  });
  it("says stopped only when newer purchases came in from the same card", () => {
    const hulu = monthly("Hulu", "2026-08-20", [9.99, 9.99, 9.99, 9.99]);
    const later = (paidFrom: string) => find([...hulu, buy("Harbor Hardware", "2026-12-20", 40, { paidFrom })])[0].status;
    expect(find(hulu)[0].status).toBe("active");
    expect(later("other card")).toBe("active");
    expect(later("card")).toBe("stopped");
  });
  it("finds what the sample budget has, on any day", () => {
    for (let i = 0; i < 400; i += 7) {
      const day = addDays("2026-01-01", i);
      const found = findRecurringCharges({ purchases: samplePurchases(day), today: day });
      const names = (status: string) => found.filter((charge) => charge.status === status).map((charge) => charge.name).sort();
      expect(names("unsure"), day).toEqual(["BrightNest Home", "Pinecone Learning"]);
      expect(names("stopped"), day).toEqual(["Hulu"]);
      expect(names("active"), day).toHaveLength(14);
    }
  });
});

describe("what the AI may be asked", () => {
  const unsure = (merchant: string, dollars: number): RecurringCharge => find(monthly(merchant, "2026-12-15", [dollars, dollars]))[0];
  it("asks about the biggest costs first and stops at the limit", () => {
    const questions = planQuestions([unsure("Small Box", 5), unsure("Big Box", 90)], new Set(), { budget: 1, everyone: 100 });
    expect(questions.map((question) => question.merchant)).toEqual(["Big Box"]);
    expect(planQuestions([unsure("Small Box", 5)], new Set(), { budget: 20, everyone: 0 })).toEqual([]);
  });
  it("never repeats a question or sends a person's name", () => {
    expect(planQuestions([unsure("Small Box", 5)], new Set(["merchant:small box"]), { budget: 9, everyone: 9 })).toEqual([]);
    expect(planQuestions([unsure("Zelle to Sam Example", 40)], new Set(), { budget: 9, everyone: 9 })).toEqual([]);
  });
  it("sends the merchant and rough numbers, nothing else", () => {
    const [question] = planQuestions([unsure("Big Box", 89.6)], new Set(), { budget: 9, everyone: 9 });
    expect(question).toEqual({ key: "merchant:big box", merchant: "Big Box", rhythm: "monthly", typicalDollars: 90, timesSeen: 2 });
  });
});
