import { describe, expect, it } from "vitest";
import { calculateEnvelopeHistory, groupEnvelopeHistory, planningMonths } from "../envelope-planning-history";
import { readCoverage } from "../spending-history/coverage";
import { envelopeReport } from "../spending-history/envelope";
import { bought, category, ledgerOf, monthsBetween, refunded, steady } from "./spending-history-fixture";
import { historyMonths, median, monthlySpending, quantile } from "../spending-history/ledger";
import { spendingPace } from "../spending-history/pace";
import { planCheck, yearProgress } from "../spending-history/plan";
import { spendingTrends, trendWindow, usualWindow } from "../spending-history/trends";

const food = category(1, "Food", 600), pets = category(2, "Pets", 50), rent = category(3, "Rent", 1500);
const transfers = category(8, "Transfer", 0, { is_system: true }), buffer = category(9, "Buffer", 0, { is_buffer: true });
const ready = (pace: ReturnType<typeof spendingPace>) => {
  if (pace.status !== "ready") throw new Error(pace.status);
  return pace;
};

describe("the spending ledger", () => {
  it("lists complete months across a new year, then the month in progress", () => {
    expect(historyMonths("2027-01-31", 3)).toEqual(["2026-10", "2026-11", "2026-12", "2027-01"]);
    expect(historyMonths("2028-03-31", 1)).toEqual(["2028-02", "2028-03"]);
  });
  it("takes the middle value in whole cents", () => {
    expect(median([300, 100, 200])).toBe(200);
    expect(median([100, 101])).toBe(101);
    expect(median([])).toBe(0);
    expect(quantile([0, 10, 20, 30, 40], 0.75)).toBe(30);
  });
  it("subtracts refunds in an envelope, and never money in without one", () => {
    const ledger = ledgerOf([
      bought("2026-10-02", 300, 1), refunded("2026-10-09", 120.5, 1),
      refunded("2026-10-15", 3000, null), bought("2026-10-16", 40, null),
    ], [food], "2026-11-03", 1);
    expect(monthlySpending(ledger)).toEqual([21950, 0]);
    expect(monthlySpending(ledger, (e) => e[3] === 0)).toEqual([17950, 0]);
  });
  it("lets a month go below zero when more came back than went out", () => {
    expect(monthlySpending(ledgerOf([refunded("2026-10-09", 80, 1)], [food], "2026-11-03", 1))).toEqual([-8000, 0]);
  });
  it("leaves out transfers and the buffer, but still counts them as recorded", () => {
    const ledger = ledgerOf([bought("2026-10-02", 500, 8), bought("2026-10-03", 75, 9), bought("2026-10-04", 10, 1)], [food, transfers, buffer], "2026-11-03", 1);
    expect(monthlySpending(ledger)).toEqual([1000, 0]);
    expect(ledger.recorded.counts).toEqual([3, 0]);
    expect(ledger.envelopes.map((e) => e.name)).toEqual(["Food"]);
  });
  it("splits one purchase between envelopes, and joins two parts of the same one", () => {
    const split = bought("2026-10-02", 100, null, "Store", { splits: [{ category_id: 1, amount: 30 }, { category_id: 1, amount: 20 }, { category_id: 2, amount: 35 }] });
    const ledger = ledgerOf([split], [food, pets], "2026-11-03", 1);
    expect(ledger.entries.map((e) => [e[3], e[5]])).toEqual([[0, 5000], [1, 3500], [-1, 1500]]);
  });
  it("ignores anything dated after today", () => {
    expect(ledgerOf([bought("2026-11-02", 10, 1), bought("2026-11-20", 99, 1)], [food], "2026-11-03", 1).entries).toHaveLength(1);
  });
  it("keeps merchants with one name but different identities apart", () => {
    const ledger = ledgerOf([bought("2026-10-02", 1, 1, "Mart", { merchant_group_id: 5 }), bought("2026-10-02", 1, 1, "Mart", { merchant_override_id: 5, merchant_group_id: 5 })], [food], "2026-11-03", 1);
    expect(ledger.merchants).toEqual([{ name: "Mart", groupId: 5 }, { name: "Mart", groupId: null }]);
  });
  it("refuses amounts it can't trust instead of guessing", () => {
    expect(() => ledgerOf([bought("2026-10-02", NaN, 1)], [food], "2026-11-03", 1)).toThrow("Invalid transaction amount");
    expect(() => ledgerOf([bought("2026-10-02", 5, 1, "Shop", { total_amount: 4 })], [food], "2026-11-03", 1)).toThrow("exceed");
  });
});

describe("which months count", () => {
  const states = (transactions: Parameters<typeof ledgerOf>[0], asOf: string, complete: number) => readCoverage(ledgerOf(transactions, [food], asOf, complete));
  it("leaves out months before the history and the one it starts partway through", () => {
    const { states: found, notes, last } = states([bought("2026-08-09", 5, 1), ...steady("2026-09", "2026-10", 50, 1)], "2026-11-03", 4);
    expect(found).toEqual(["before", "partial", "counted", "counted"]);
    expect(notes).toEqual([{ kind: "partial", month: 1 }]);
    expect(last).toBe(3);
  });
  it("counts a first month that's recorded from its first day", () => {
    expect(states(steady("2026-09", "2026-10", 50, 1), "2026-11-03", 2).states).toEqual(["counted", "counted"]);
  });
  it("doesn't read an empty month as spending nothing", () => {
    const { states: found, notes } = states([...steady("2026-07", "2026-08", 50, 1), ...steady("2026-10", "2026-10", 50, 1)], "2026-11-03", 4);
    expect(found).toEqual(["counted", "counted", "empty", "counted"]);
    expect(notes).toContainEqual({ kind: "empty", month: 2 });
  });
  it("waits for the newest month to look finished", () => {
    const old = steady("2026-08", "2026-09", 50, 1);
    expect(states([...old, bought("2026-10-26", 5, 1)], "2026-11-03", 3).states[2]).toBe("unfinished");
    expect(states([...old, bought("2026-10-27", 5, 1)], "2026-11-03", 3).states[2]).toBe("counted");
    expect(states([...old, bought("2026-10-12", 5, 1), bought("2026-11-01", 5, 1)], "2026-11-03", 3).states[2]).toBe("counted");
  });
  it("finds the unfinished month when nothing came after it", () => {
    const { states: found, last } = states([...steady("2026-08", "2026-08", 50, 1), bought("2026-09-10", 5, 1)], "2026-11-03", 3);
    expect(found).toEqual(["counted", "unfinished", "empty"]);
    expect(last).toBe(0);
  });
  it("warns about a month with far fewer transactions than usual", () => {
    const many = (month: string, n: number) => Array.from({ length: n }, (_, i) => bought(`${month}-${String(i + 1).padStart(2, "0")}`, 5, 1)).concat(bought(`${month}-28`, 5, 1));
    const { notes, states: found } = states([...many("2026-07", 19), ...many("2026-08", 19), ...many("2026-09", 4), ...many("2026-10", 19)], "2026-11-03", 4);
    expect(found).toEqual(["counted", "counted", "counted", "counted"]);
    expect(notes).toEqual([{ kind: "thin", month: 2, count: 5, usual: 20 }]);
  });
  it("names a card that went quiet, but not one that stopped being used", () => {
    const card = (from: string, to: string, id: number) => monthsBetween(from, to).flatMap((m) => [3, 9, 15].map((d) => bought(`${m}-${String(d).padStart(2, "0")}`, 5, 1, "Shop", { credit_card_id: id })));
    const everyday = steady("2026-01", "2026-10", 50, 1);
    expect(states([...everyday, ...card("2026-01", "2026-09", 4)], "2026-11-03", 10).notes).toEqual([{ kind: "quiet", month: 9, source: { kind: "card", id: 4 }, usual: 3 }]);
    expect(states([...everyday, ...card("2026-01", "2026-05", 4), ...card("2026-07", "2026-10", 4)], "2026-11-03", 10).notes).toEqual([{ kind: "quiet", month: 5, source: { kind: "card", id: 4 }, usual: 3 }]);
    expect(states([...everyday, ...card("2026-01", "2026-05", 4)], "2026-11-03", 10).notes).toEqual([]);
  });
  it("says nothing counts in an empty budget", () => {
    expect(states([], "2026-11-03", 3)).toEqual({ states: ["before", "before", "before"], last: -1, notes: [] });
  });
});

describe("pace", () => {
  const history = [...steady("2026-05", "2026-10", 400, 1), ...monthsBetween("2026-05", "2026-10").map((m) => bought(`${m}-03`, 1500, 3, "Landlord"))];
  const pace = (extra: Parameters<typeof ledgerOf>[0], asOf: string, id: number | null = null) => {
    const ledger = ledgerOf([...history, ...extra], [food, rent], asOf, 6);
    return spendingPace(ledger, readCoverage(ledger), id);
  };
  it("compares the same days, not the whole month", () => {
    const found = ready(pace([bought("2026-11-01", 200, 1), bought("2026-11-03", 1500, 3, "Landlord"), bought("2026-11-12", 250, 1)], "2026-11-12"));
    expect(found).toMatchObject({ verdict: "faster", day: 12, behind: false, now: 195000, usual: 170000, reached: 0, usualMonth: 190000 });
    expect(found.finish).toEqual({ low: 215000, middle: 215000, high: 215000 });
    expect(found.ahead).toMatchObject([{ id: 1, now: 45000, usual: 20000 }]);
    expect(found.points[11]).toMatchObject({ day: 12, now: 195000, usual: 170000 });
    expect(found.points[12].now).toBeNull();
  });
  it("isn't moved much by one big month", () => {
    expect(ready(pace([bought("2026-07-05", 5000, 1), bought("2026-11-01", 200, 1), bought("2026-11-03", 1500, 3)], "2026-11-05"))).toMatchObject({ verdict: "usual", usual: 170000, high: 670000 });
  });
  it("points out a bill that usually has arrived by now", () => {
    const found = ready(pace([bought("2026-11-01", 200, 1), bought("2026-11-09", 5, 1)], "2026-11-10"));
    expect(found.verdict).toBe("slower");
    expect(found.waiting).toMatchObject([{ id: 3, now: 0, usual: 150000 }]);
  });
  it("doesn't wait for something that isn't bought every month", () => {
    const shoes = ["2026-05", "2026-07", "2026-08", "2026-10"].map((m) => bought(`${m}-02`, 90, 2));
    const ledger = ledgerOf([...history, ...shoes, bought("2026-11-09", 200, 1), bought("2026-11-03", 1500, 3)], [food, rent, pets], "2026-11-10", 6);
    const found = ready(spendingPace(ledger, readCoverage(ledger)));
    expect(found.waiting).toEqual([]);
    expect(found.envelopes.find((e) => e.id === 2)).toMatchObject({ now: 0, usual: 9000 });
  });
  it("gives no verdict in the first days of a month", () => {
    expect(ready(pace([bought("2026-11-01", 900, 1)], "2026-11-04")).verdict).toBe("early");
  });
  it("stops at the newest transaction when it's old, so a late import doesn't look slow", () => {
    const found = ready(pace([bought("2026-11-01", 200, 1), bought("2026-11-03", 1500, 3), bought("2026-11-10", 10, 1)], "2026-11-29"));
    expect(found).toMatchObject({ day: 10, behind: true, verdict: "usual", usual: 170000 });
    expect(ready(pace([bought("2026-11-01", 200, 1), bought("2026-11-03", 1500, 3), bought("2026-11-10", 10, 1)], "2026-11-13"))).toMatchObject({ day: 13, behind: false });
  });
  it("says so when nothing is recorded yet, or there's too little history", () => {
    expect(pace([], "2026-11-12")).toEqual({ status: "quiet", latest: "2026-10-28" });
    const ledger = ledgerOf(steady("2026-09", "2026-11", 400, 1), [food], "2026-11-12", 6);
    expect(spendingPace(ledger, readCoverage(ledger))).toEqual({ status: "history", months: 2 });
  });
  it("compares the end of a short month with whole months", () => {
    const ledger = ledgerOf([...steady("2026-11", "2027-02", 400, 1), ...["2026-11", "2026-12", "2027-01"].map((m) => bought(`${m}-30`, 100, 1))], [food], "2027-02-28", 6);
    expect(ready(spendingPace(ledger, readCoverage(ledger)))).toMatchObject({ now: 40000, usual: 50000 });
  });
  it("keeps cumulative daily amounts through leap day, including refunds and longer prior months", () => {
    const ledger = ledgerOf([
      ...steady("2027-11", "2028-01", 40, 1), bought("2027-12-31", 25, 1),
      bought("2028-02-02", 50, 1), refunded("2028-02-03", 12, 1), bought("2028-02-29", 2, 1),
    ], [food], "2028-02-29", 6);
    const found = ready(spendingPace(ledger, readCoverage(ledger)));
    expect(found.points[1].now).toBe(5000);
    expect(found.points[2].now).toBe(3800);
    expect(found.points[27].high).toBe(4000);
    expect(found.points[28]).toMatchObject({ now: 4000, high: 6500 });
  });
  it("can follow one envelope", () => {
    expect(ready(pace([bought("2026-11-09", 200, 1), bought("2026-11-03", 1500, 3)], "2026-11-10", 3))).toMatchObject({ now: 150000, usual: 150000, verdict: "usual" });
  });
});

describe("trends", () => {
  const compare = (transactions: Parameters<typeof ledgerOf>[0], by: "envelope" | "merchant" = "envelope", pick = usualWindow, asOf = "2026-11-03") => {
    const ledger = ledgerOf(transactions, [food, pets, rent], asOf), window = pick(readCoverage(ledger))!;
    return spendingTrends(ledger, window, by);
  };
  const sixBefore = (coverage: ReturnType<typeof readCoverage>) => trendWindow(coverage, 6, "before");

  it("prefers the same months last year, then the months before, then a shorter look", () => {
    const window = (from: string) => usualWindow(readCoverage(ledgerOf(steady(from, "2026-10", 50, 1), [food], "2026-11-03")));
    expect(window("2025-05")).toMatchObject({ range: 6, against: "year", recent: [18, 19, 20, 21, 22, 23], earlier: [6, 7, 8, 9, 10, 11] });
    expect(window("2025-11")).toMatchObject({ range: 6, against: "before", earlier: [12, 13, 14, 15, 16, 17] });
    expect(window("2026-06")).toMatchObject({ range: 3, against: "before", recent: [21, 22, 23], earlier: [19, 20] });
    expect(window("2026-08")).toBeNull();
  });
  it("ends at the last finished month, and drops both years of a missing one", () => {
    const transactions = [...steady("2025-01", "2026-09", 50, 1).filter((t) => !t.date.startsWith("2026-07")), bought("2026-10-04", 9, 1)];
    expect(usualWindow(readCoverage(ledgerOf(transactions, [food], "2026-11-03")))).toMatchObject({ recent: [17, 18, 19, 21, 22], earlier: [5, 6, 7, 9, 10] });
  });
  it("says what rose and fell in an average month, and how many stayed put", () => {
    const found = compare([...steady("2025-11", "2026-04", 600, 1), ...steady("2026-05", "2026-10", 700, 1), ...steady("2025-11", "2026-04", 90, 2), ...steady("2026-05", "2026-10", 50, 2), ...steady("2025-11", "2026-10", 1500, 3)], "envelope", sixBefore);
    expect(found.up).toMatchObject([{ name: "Food", envelopeId: 1, before: 60000, now: 70000, change: 10000, percent: 17, once: null }]);
    expect(found.down).toMatchObject([{ name: "Pets", change: -4000, percent: -44 }]);
    expect(found.steady).toBe(1);
    expect(found.total).toMatchObject({ before: 219000, now: 225000, change: 6000, percent: 3 });
  });
  it("leaves out changes too small to matter, or no bigger than the usual ups and downs", () => {
    const uneven = monthsBetween("2025-11", "2026-10").map((m, i) => bought(`${m}-10`, i < 6 ? [580, 660][i % 2] : [620, 700][i % 2], 1));
    const found = compare([...steady("2025-11", "2026-04", 20, 2), ...steady("2026-05", "2026-10", 28, 2), ...uneven, ...steady("2025-11", "2026-10", 1500, 3)], "envelope", sixBefore);
    expect(found).toMatchObject({ up: [], down: [], once: [], steady: 3 });
  });
  it("lists a small rise in a steady bill, even when it started partway through", () => {
    const found = compare([...steady("2025-11", "2026-05", 1650, 3), ...steady("2026-06", "2026-10", 1712, 3)], "envelope", sixBefore);
    expect(found.up).toMatchObject([{ name: "Rent", change: 5167, percent: 3 }]);
  });
  it("sets one large purchase apart from a trend", () => {
    const found = compare([...steady("2025-11", "2026-10", 50, 2), bought("2026-08-14", 1900, 2, "Animal Hospital")], "envelope", sixBefore);
    expect(found.up).toEqual([]);
    expect(found.once).toMatchObject([{ name: "Pets", once: { merchant: "Animal Hospital", amount: 190000, month: 21, day: 14 } }]);
  });
  it("still sees a regular bill going up, though each one is large", () => {
    const bill = (from: string, to: string, amount: number) => monthsBetween(from, to).map((m) => bought(`${m}-01`, amount, 3, "Landlord"));
    const found = compare([...steady("2025-11", "2026-10", 50, 1), ...bill("2025-11", "2026-04", 1500), ...bill("2026-05", "2026-10", 1700)], "envelope", sixBefore);
    expect(found.up).toMatchObject([{ name: "Rent", change: 20000, once: null, drivers: [{ name: "Landlord", change: 20000, visits: { cause: "each", eachBefore: 150000, eachNow: 170000 } }] }]);
  });
  it("tells going more often from paying more each time", () => {
    const cafe = (from: string, to: string, days: number, amount: number, name: string) => monthsBetween(from, to).flatMap((m) => Array.from({ length: days }, (_, i) => bought(`${m}-${String(i + 1).padStart(2, "0")}`, amount, 1, name)));
    const found = compare([
      ...steady("2025-11", "2026-10", 50, 2),
      ...cafe("2025-11", "2026-04", 4, 5, "Cafe"), ...cafe("2026-05", "2026-10", 10, 5, "Cafe"),
      ...cafe("2025-11", "2026-04", 4, 30, "Market"), ...cafe("2026-05", "2026-10", 4, 42, "Market"),
    ], "merchant", sixBefore);
    expect(found.up.map((r) => [r.name, r.visits?.cause])).toEqual([["Market", "each"], ["Cafe", "often"]]);
    expect(found.up[1].visits).toMatchObject({ visitsBefore: 4, visitsNow: 10, eachNow: 500 });
  });
  it("says when something is new or stopped instead of dividing by nothing", () => {
    const found = compare([...steady("2025-11", "2026-10", 50, 2), ...steady("2026-07", "2026-10", 80, 1, "Gym"), ...steady("2025-11", "2026-02", 60, 3, "Old phone")], "merchant", sixBefore);
    expect(found.up).toMatchObject([{ name: "Gym", before: 0, percent: null, since: 20, until: null }]);
    expect(found.down).toMatchObject([{ name: "Old phone", now: 0, since: null, until: 15 }]);
  });
  it("counts a refund against the envelope it came back to", () => {
    const found = compare([...steady("2025-11", "2026-10", 50, 2), ...steady("2026-05", "2026-10", 100, 1), ...monthsBetween("2026-05", "2026-10").map((m) => refunded(`${m}-20`, 100, 1))], "envelope", sixBefore);
    expect(found.up).toEqual([]);
  });
});

describe("plan check", () => {
  const asOf = "2026-11-12";
  const check = (transactions: Parameters<typeof ledgerOf>[0], categories: Parameters<typeof ledgerOf>[1], range: 3 | 6 | 12 = 12) => {
    const ledger = ledgerOf(transactions, categories, asOf);
    return planCheck(ledger, readCoverage(ledger), range);
  };
  const ups = [...steady("2025-11", "2026-04", 600, 1), ...steady("2026-05", "2026-10", 750, 1)];

  it("counts how often the everyday envelopes went over together", () => {
    const found = check([...ups, ...steady("2025-11", "2026-10", 40, 2)], [food, pets]);
    expect(found).toMatchObject({ plan: 65000, counted: 12, over: 6, averageOver: 14000, average: 71500 });
    expect(found.months[0]).toEqual({ month: 12, spent: 64000 });
  });
  it("covers only the months asked for", () => {
    expect(check(ups, [food], 3)).toMatchObject({ counted: 3, over: 3 });
  });
  it("suggests the same amount as the Envelopes page", () => {
    const transactions = [...ups, refunded("2026-09-14", 90, 1)];
    const splits = transactions.map((t) => ({ category_id: 1, transaction_id: t.id, amount: t.splits[0].amount, transactions: { date: t.date, description: "", transaction_type: t.transaction_type, budget_account_id: 7 } }));
    const history = groupEnvelopeHistory(7, planningMonths("2026-11"), [{ id: 1, created_at: food.created_at, is_system: false, is_buffer: false, is_archived: false, prior: [] }], splits)[1];
    const expected = calculateEnvelopeHistory({ type: "monthly", plan: 600, available: 0 }, history, 6, true);
    const [row] = check(transactions, [food], 6).rows;
    expect(row.analysis).toMatchObject({ rec: "up", suggestion: expected.suggestion, average: expected.average, over: expected.over, count: 6 });
    expect(row.months).toEqual([75000, 75000, 75000, 75000, 66000, 75000]);
  });
  it("doesn't count a missing month as a month under plan", () => {
    const found = check(ups.filter((t) => !t.date.startsWith("2026-08")), [food]);
    expect(found).toMatchObject({ counted: 11, over: 5 });
    expect(found.rows[0].analysis.count).toBe(11);
    expect(found.rows[0].months[9]).toBeNull();
  });
  it("puts amounts worth changing first, and leaves out what isn't monthly", () => {
    const yearly = category(4, "Insurance", 100, { category_type: "accumulation", annual_target: 1200 }), old = category(5, "Old", 20, { is_archived: true }), trip = category(6, "Trip", 90, { is_goal: true });
    const found = check([...ups, ...steady("2025-11", "2026-10", 50, 2), ...steady("2025-11", "2026-10", 30, 4), ...steady("2025-11", "2026-10", 20, 5), ...steady("2025-11", "2026-10", 10, null)], [pets, food, yearly, old, trip]);
    expect(found.rows.map((r) => r.envelope.name)).toEqual(["Food", "Pets"]);
    expect(found.outside).toEqual({ unassigned: 1000, archived: 2000, planned: 3000 });
    expect(found.plan).toBe(65000);
  });
  it("tracks a yearly cost through the calendar year", () => {
    const insurance = category(4, "Insurance", 100, { category_type: "accumulation", annual_target: 1300, current_balance: 150 });
    const ledger = ledgerOf([...steady("2024-11", "2026-10", 20, 1), bought("2025-03-02", 500, 4), bought("2025-09-02", 520, 4), bought("2026-03-02", 610, 4)], [food, insurance], asOf);
    expect(yearProgress(ledger, readCoverage(ledger), ledger.envelopes[1])).toMatchObject({ yearly: 130000, spent: 61000, left: 69000, lastYear: 102000, short: 54000 });
  });
  it("works out a yearly amount from the monthly one, and only totals a whole last year", () => {
    const ledger = ledgerOf(steady("2025-06", "2026-10", 20, 4), [category(4, "Gifts", 50, { category_type: "accumulation" })], asOf);
    expect(yearProgress(ledger, readCoverage(ledger), ledger.envelopes[0])).toMatchObject({ yearly: 60000, spent: 20000, lastYear: null });
  });
});

describe("one envelope", () => {
  const asOf = "2026-11-12";
  const report = (transactions: Parameters<typeof ledgerOf>[0], envelope = food, range: 6 | 12 | 24 = 6) => {
    const ledger = ledgerOf([...steady("2024-11", "2026-10", 10, 2), ...transactions], [envelope, pets], asOf);
    return envelopeReport(ledger, readCoverage(ledger), envelope.id, range);
  };
  it("describes a typical month and purchase, with this month kept out of the average", () => {
    const found = report([...steady("2025-01", "2026-10", 400, 1), bought("2026-08-08", 600, 1, "Party store"), bought("2026-11-02", 999, 1)])!;
    expect(found).toMatchObject({ from: "2026-05-01", counted: 6, typical: 40000, average: 50000, low: 40000, high: 100000 });
    expect(found.months.at(-1)).toMatchObject({ state: "current", spent: 99900 });
    expect(found.purchases).toMatchObject({ count: 14, typical: 20000, largest: { amount: 99900 } });
  });
  it("ranks merchants after refunds", () => {
    const found = report([...steady("2026-01", "2026-10", 100, 1, "Market"), bought("2026-09-03", 900, 1, "Outlet"), refunded("2026-09-09", 700, 1, "Outlet")])!;
    expect(found.merchants.map((m) => [m.name, m.spent, m.count])).toEqual([["Market", 60000, 12], ["Outlet", 20000, 1]]);
    expect(found.merchants[0].share).toBe(0.75);
    expect(found.refunds).toBe(70000);
  });
  it("points out purchases far from this envelope's own normal", () => {
    expect(report([...steady("2026-01", "2026-10", 100, 1), bought("2026-09-03", 480, 1, "Outlet")])!.standouts).toMatchObject([{ merchant: "Outlet", amount: 48000 }]);
    expect(report(steady("2026-01", "2026-10", 100, 1))!.standouts).toEqual([]);
    expect(report([bought("2026-09-03", 480, 1), bought("2026-09-04", 5, 1)])!.standouts).toEqual([]);
  });
  it("marks a new merchant only in an envelope with some history", () => {
    const found = report([...steady("2026-01", "2026-10", 100, 1, "Market"), bought("2026-10-03", 30, 1, "Meal kit")])!;
    expect(found.merchants.map((m) => [m.name, m.fresh])).toEqual([["Market", false], ["Meal kit", true]]);
    expect(report(steady("2026-10", "2026-10", 100, 1, "Market"))!.merchants[0].fresh).toBe(false);
  });
  it("doesn't count months before the envelope was used", () => {
    expect(report(steady("2026-08", "2026-10", 90, 1))).toMatchObject({ counted: 3, typical: 9000 });
  });
  it("covers only as much of the range as the budget has history for", () => {
    const ledger = ledgerOf([bought("2026-10-20", 30, 1), bought("2026-11-03", 20, 1)], [food], asOf);
    expect(envelopeReport(ledger, readCoverage(ledger), 1, 12)).toMatchObject({ from: "2026-10-20", counted: 0, spent: 5000 });
  });
  it("shows an archived envelope's history without a plan", () => {
    const found = report(steady("2025-06", "2026-06", 90, 1), category(1, "Daycare", 900, { is_archived: true }), 24)!;
    expect(found).toMatchObject({ analysis: null, year: null });
    expect(found.spent).toBe(117000);
  });
  it("compares everyday envelopes with their plan, and yearly ones with their year", () => {
    expect(report(steady("2025-06", "2026-10", 700, 1))!.analysis).toMatchObject({ over: 6, count: 6, rec: "up" });
    expect(report(steady("2025-06", "2026-10", 20, 1), category(1, "Gifts", 50, { category_type: "accumulation" }))).toMatchObject({ analysis: null, year: { yearly: 60000, spent: 20000 } });
  });
  it("gives the same advice as the plan check, however long a period is shown", () => {
    const spending = [...steady("2024-11", "2026-04", 300, 1), ...steady("2026-05", "2026-10", 700, 1)];
    const [short, long] = [6, 24].map((range) => report(spending, food, range as 6 | 24)!.analysis);
    expect(short).toMatchObject({ rec: "up", count: 6 });
    expect(long).toEqual(short);
  });
  it("keeps earlier imports for the selected envelope even when it isn't first in the ledger", () => {
    const requested = category(52, "Lunch", 60, { created_at: "2026-09-25T00:00:00Z" });
    const ledger = ledgerOf([
      ...steady("2024-11", "2026-10", 50, 2), bought("2025-01-02", 40, 52), bought("2026-10-03", 10, 52),
    ], [pets, requested], asOf);
    const coverage = readCoverage(ledger);
    const analysis = envelopeReport(ledger, coverage, requested.id, 6)!.analysis;
    expect(analysis).toMatchObject({ count: 6, fullFrom: 0 });
    expect(analysis).toEqual(planCheck(ledger, coverage, 6).rows.find((row) => row.envelope.id === requested.id)?.analysis);
  });
  it("counts the months a yearly cost was spent in", () => {
    const found = report([bought("2026-06-02", 700, 1), bought("2026-09-02", 650, 1), bought("2025-12-02", 90, 1)], category(1, "Insurance", 120, { category_type: "accumulation" }));
    expect(found).toMatchObject({ counted: 6, active: 2, total: 135000, typical: 0, high: 70000 });
  });
  it("returns null for an unknown envelope", () => {
    const ledger = ledgerOf([], [food], asOf);
    expect(envelopeReport(ledger, readCoverage(ledger), 99, 6)).toBeNull();
  });
});
