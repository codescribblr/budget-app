import { describe, expect, it } from "vitest";
import { changeAlert } from "../alerts";
import { findRecurringCharges } from "../find";
import { toPurchases, type BudgetTransaction } from "../purchases";
import { addDays, addMonths } from "../schedule";
import type { DateOnly, Purchase } from "../types";

// Everything here is made up. Each case is a kind of history that once fooled the search.
const today = "2026-12-27";
let id = 0;
const buy = (merchant: string, date: DateOnly, dollars: number, extra: Partial<Purchase> = {}): Purchase => ({
  id: ++id, date, merchant, merchantKey: merchant.toLowerCase(), description: merchant.toUpperCase(),
  cents: Math.round(dollars * 100), envelope: null, paidFrom: "card", ...extra,
});
/** Latest amount first. */
const series = (merchant: string, latest: DateOnly, amounts: number[], { every = 1, ...extra }: Partial<Purchase> & { every?: number } = {}) =>
  amounts.map((amount, i) => buy(merchant, addMonths(latest, -i * every), amount, extra));
const find = (...purchases: Purchase[][]) => findRecurringCharges({ purchases: purchases.flat(), today });
const summary = (...purchases: Purchase[][]) =>
  find(...purchases)
    .map(({ status, rhythm, purchases: paid, expectedCents, price }) => [status, rhythm, paid.length, price === "fixed" ? expectedCents : "varies"].join(" "))
    .sort();

describe("one company, several bills", () => {
  it("tells two houses apart by their account numbers, even when the amounts cross", () => {
    const home = series("Riverbend Electric", "2026-12-09", [122, 97, 214, 183, 92, 64, 133], { description: "RIVERBEND ELECTRIC BILL PAY 400100200300" });
    const cabin = series("Riverbend Electric", "2026-12-11", [134, 88, 63, 172, 99], { description: "RIVERBEND ELECTRIC BILL PAY 400100209999" });
    const found = find(home, cabin);
    expect(found.map((charge) => charge.purchases.length).sort()).toEqual([5, 7]);
    for (const charge of found) expect(new Set(charge.purchases.map((purchase) => purchase.description)).size).toBe(1);
  });
  it("sees two of the same plan on the same day", () => {
    const plan = [58, 58, 58, 58, 58];
    expect(summary(series("Oakline Pest", "2026-12-08", plan), series("Oakline Pest", "2026-12-08", plan))).toEqual([
      "active monthly 5 5800", "active monthly 5 5800",
    ]);
  });
  it("finds yearly web domains that all cost the same", () => {
    const domains = ["2026-10-22", "2026-06-17", "2026-02-25"].map((date) => series("Harbor Domains", date, [14.4, 13.8, 13.7], { every: 12 }));
    expect(summary(...domains)).toEqual(Array(3).fill("active yearly 3 1440"));
  });
  it("finds a monthly gift among other payments to the same place", () => {
    const gift = series("Hillside Community", "2026-12-07", [65, 65, 65, 65, 65, 65]);
    const extras = [["2026-11-24", 310], ["2026-10-19", 22], ["2026-10-13", 4], ["2026-08-21", 6.5], ["2026-07-15", 85]] as const;
    expect(summary(gift, extras.map(([date, amount]) => buy("Hillside Community", date, amount)))).toEqual(["active monthly 6 6500"]);
  });
});

describe("prices that change", () => {
  it("follows one history through a big jump and only calls it news once", () => {
    const paid = series("Xfinity", "2026-11-18", [92, 68, 68, 68, 49, 49, 49]);
    const at = (day: DateOnly, more: Purchase[] = []) => findRecurringCharges({ purchases: [...paid, ...more], today: day })[0];
    expect(changeAlert(at("2026-11-19"), "2026-11-19")).toMatchObject({ cents: 9200, usualCents: 6800 });
    const next = at("2026-12-19", [buy("Xfinity", "2026-12-18", 92)]);
    expect(next.purchases).toHaveLength(8);
    expect(changeAlert(next, "2026-12-19")).toBeNull();
  });
  it("expects last year's price for a yearly bill, and notices when a card fee goes up", () => {
    const [fee] = find(series("Summit Card", "2026-12-15", [125, 80, 80], { every: 12, description: "ANNUAL MEMBERSHIP FEE" }));
    expect(fee).toMatchObject({ rhythm: "yearly", expectedCents: 12500, nextDate: "2027-12-15" });
    expect(changeAlert(fee, today)).toMatchObject({ usualCents: 8000 });
  });
  it("finds a big yearly bill that drifts by a week or so", () => {
    const tax = [["2024-11-20", 3105], ["2025-11-13", 3270], ["2026-11-04", 3245]] as const;
    expect(summary(tax.map(([date, amount]) => buy("Example Cnty Web", date, amount)))).toEqual(["active yearly 3 324500"]);
  });
});

describe("one charge from a company we know", () => {
  it("reads the plan from the price", () => {
    expect(summary([buy("LastPass", "2026-12-04", 36)])).toEqual(["active yearly 1 3600"]);
    expect(summary([buy("GEICO", "2026-12-03", 640)])).toEqual(["active twice-a-year 1 64000"]);
    expect(summary([buy("GEICO", "2026-12-03", 110)])).toEqual(["active monthly 1 11000"]);
  });
  it("doesn't join two yearly phone plans into one quarterly bill", () => {
    expect(summary([buy("Mint Mobile", "2026-08-14", 180), buy("Mint Mobile", "2026-11-14", 240)])).toEqual([
      "active yearly 1 18000", "active yearly 1 24000",
    ]);
  });
  it("believes one charge that calls itself a subscription, but not a renewal or a payment to a person", () => {
    const one = (description: string) => summary([buy("Bluefin Motors", "2026-09-22", 87, { description })])[0];
    expect(one("BLUEFIN SUBSCRIPTION")).toMatch(/^active yearly 1/);
    expect(one("BLUEFIN TAG RENEWAL")).toMatch(/^unsure/);
    expect(one("ZELLE TO SAM MEMBERSHIP")).toMatch(/^unsure/);
  });
});

describe("coincidences", () => {
  it("isn't fooled by lunch", () => {
    const lunches = [2, 9, 17, 31, 33, 45, 61, 64, 80, 92, 95, 121, 124, 150, 153].map((ago, i) =>
      buy("Corner Grill", addDays(today, -ago), i % 3 ? 9.35 : 5.65));
    expect(find(lunches)).toEqual([]);
  });
  it("doesn't mistake a helper paid most weeks for a monthly or yearly bill", () => {
    const visits = Array.from({ length: 110 }, (_, i) => i * 7 + [0, 2, -2, 3, 0, -3][i % 6]).filter((_, i) => i % 9 !== 4);
    const paid = visits.map((ago, i) =>
      buy("PayPal", addDays("2026-12-20", -ago), i % 4 ? 90 : 95, { description: "PAYPAL INST XFER 261201 TIDYHELPER" }));
    for (const charge of find(paid)) expect(["weekly", "every-2-weeks"]).toContain(charge.rhythm);
  });
  it("isn't fooled by the same gift two years running", () => {
    expect(find([buy("Birch Department Store", "2025-12-11", 18.45), buy("Birch Department Store", "2026-12-19", 18.45)])).toEqual([]);
  });
  it("believes the merchant's name over a town in the bank's text", () => {
    // "Travelers" is also an insurance company.
    const trips = series("Goodwill", "2026-12-14", [12, 19, 8, 23], { every: 3, description: "GW STORE TRAVELERS BAY" });
    expect(find(trips)).toEqual([]);
  });
});

describe("things that ended", () => {
  const other = [buy("Birch Department Store", "2026-12-20", 41, { paidFrom: "new card" })];
  it("gives up on a card that went quiet, but not on a late import", () => {
    const hulu = (latest: DateOnly) => series("Hulu", latest, [9.99, 9.99, 9.99, 9.99], { paidFrom: "old card" });
    expect(find(hulu("2026-06-20"), other)[0].status).toBe("stopped");
    expect(find(hulu("2026-10-20"), other)[0].status).toBe("active");
  });
  it("forgets it six months later", () => {
    expect(find(series("Hulu", "2025-12-20", [9.99, 9.99, 9.99, 9.99]), other)).toEqual([]);
  });
});

describe("what counts as a purchase", () => {
  const row = (description: string, extra: Partial<BudgetTransaction> = {}): BudgetTransaction => ({
    id: ++id, date: "2026-12-01", description, amount: 50, type: "expense",
    merchant: { key: "m1", name: "Example" }, envelopes: [{ name: "Bills", system: false }], paidFrom: "Checking", ...extra,
  });
  const kept = (description: string, extra?: Partial<BudgetTransaction>) => toPurchases([row(description, extra)]).length === 1;

  it("leaves out income, transfers, card payments and savings", () => {
    expect(kept("PAYCHECK", { type: "income" })).toBe(false);
    expect(kept("ANYTHING", { envelopes: [{ name: "Transfer", system: true }] })).toBe(false);
    expect(kept("CHASE CREDIT CRD EPAY 261208")).toBe(false);
    expect(kept("ONLINE TRANSFER TO SAVINGS")).toBe(false);
  });
  it("keeps bills that look a bit like those", () => {
    expect(kept("OAKLINE HOA ONLINEPAY 100200")).toBe(true);
    expect(kept("CHASE MORTGAGE PAYMENT")).toBe(true);
    expect(kept("PAYPAL INST XFER 261201 EXAMPLESHOP")).toBe(true);
  });
  it("names a payment the app only filed as a check or fee", () => {
    const [fee] = toPurchases([row("MONTHLY SERVICE FEE", { merchant: { key: "g1", name: "System: Fees" } })]);
    expect(fee).toMatchObject({ merchant: "MONTHLY SERVICE FEE", merchantKey: "text:monthly service fee" });
  });
  it("looks past PayPal to who was paid", () => {
    const paid = (payee: string, latest: DateOnly, dollars: number) =>
      series("PayPal", latest, [dollars, dollars, dollars, dollars], { description: `PAYPAL INST XFER 261201 ${payee}` });
    const found = find(paid("LESSONSCO", "2026-12-05", 60), paid("CLUBHOUSE", "2026-12-08", 60));
    expect(found.map((charge) => charge.name).sort()).toEqual(["PayPal (clubhouse)", "PayPal (lessonsco)"]);
  });
});
