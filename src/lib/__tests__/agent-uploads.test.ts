import { describe, expect, it } from "vitest";
import { fingerprints, matchUpload, type KnownRow, type Look, type UploadedRow } from "../agents/upload-matching";

const PLACE = { kind: "account", id: 1 } as const;
const coffee: UploadedRow = { date: "2026-12-10", description: "Made-up Coffee", type: "expense", amount: 4.5, original: {} };
const row = (more: Partial<UploadedRow> = {}): UploadedRow => ({ ...coffee, ...more });
const look = ({ date = coffee.date, description = coffee.description, ...more }: Partial<Look> & { date?: string } = {}): Look => ({
  hash: null, type: "expense", amount: 4.5, description, merchant: null, reference: null,
  days: { shown: date, purchased: null, posted: null }, descriptions: new Set([description.toLowerCase()]), ...more,
});
const known = ({ id = 1, status = "already_saved", sameAccount = true, uploaded = true, unsure, ...more }: Partial<KnownRow> & Parameters<typeof look>[0] = {}): KnownRow => ({
  id, status, sameAccount, uploaded, unsure, looks: more.looks ?? [look(more)],
});
/** A row from a file that shows the day of the purchase and the day it posted. */
const both = (purchased: string, posted: string, more: Partial<UploadedRow> = {}) => row({ date: posted, original: { "Transaction Date": purchased, "Post Date": posted, ...more.original }, ...(more.description ? { description: more.description } : {}) });
const posted = (day: string, original = {}) => row({ date: day, original: { "Posted Date": day, ...original } });
const days = (purchased: string | null, day: string | null) => ({ shown: (day ?? purchased)!, purchased, posted: day });
const prints = (rows: UploadedRow[], place: { kind: "account" | "card"; id: number } = PLACE) => fingerprints(place, rows).map((one) => one.hash);
const match = (rows: UploadedRow[], here: KnownRow[], wholeDays = false) => {
  const found = fingerprints(PLACE, rows);
  return matchUpload(rows.map((one, at) => ({ ...one, ...found[at] })), here, () => wholeDays);
};
const statuses = (...args: Parameters<typeof match>) => match(...args).map((one) => one.status);

describe("the fingerprint of an uploaded transaction", () => {
  it("is the same in every download, and different for each identical purchase", () => {
    const [first, second] = prints([row(), row()]);
    expect(prints([row({ description: " made-up  COFFEE " })])).toEqual([first]);
    expect(first).toMatch(/^bank:[0-9a-f]{64}$/);
    expect(second).not.toBe(first);
  });

  it.each([
    ["day", { date: "2026-12-11" }], ["direction", { type: "income" as const }], ["amount", { amount: 4.51 }], ["description", { description: "Made-up Tea" }],
    ["bank's id", { original: { "Transaction ID": "AB-1001" } }],
  ])("depends on the %s", (_what, more) => expect(prints([row(more)])).not.toEqual(prints([row()])));

  it("depends on the account, even when a card has the same number", () => {
    expect(new Set([...prints([row()]), ...prints([row()], { kind: "account", id: 2 }), ...prints([row()], { kind: "card", id: 1 })]).size).toBe(3);
  });

  it("depends on both days, because two identical purchases can post on different ones", () => {
    expect(prints([both("2026-12-24", "2026-12-24")])).not.toEqual(prints([both("2026-12-24", "2026-12-28")]));
  });

  it("depends on the wording even with an id, because a bank can use one id for everything", () => {
    const withId = (id: string, description: string) => prints([row({ description, original: { FITID: id } })])[0];
    expect(withId("AB-1001", "Bakery")).not.toBe(withId("AB-1001", "City Parking"));
    expect(withId("0000000000", "Coffee")).toBe(prints([row({ description: "Coffee" })])[0]);
  });
});

describe("an uploaded transaction", () => {
  it("is skipped only once for each one Jarback has", () => {
    expect(statuses([row(), row(), row()], [known(), known({ status: "already_waiting" })])).toEqual(["already_saved", "already_waiting", "new"]);
  });

  it("stays left out when a person left it out", () => {
    expect(statuses([row()], [known({ status: "left_out_before", type: null })])).toEqual(["left_out_before"]);
  });

  it.each([
    ["another direction", { type: "income" as const }], ["another amount", { amount: 5 }], ["another day", { date: "2026-12-09" }],
    ["one left out with other wording", { status: "left_out_before" as const, description: "Something else" }],
  ])("is new next to %s", (_what, more) => expect(statuses([row()], [known(more)])).toEqual(["new"]));

  it.each([
    ["other wording on the same day", { description: "SQ *MU CFE" }, "Same day and amount"],
    ["no account", { sameAccount: false }, "Same day and amount"],
    ["a bank feed's nearby date", { date: "2026-12-08", uploaded: false }, "similar description"],
    ["the same bank id on another day", { date: "2026-12-30", reference: "ab-1001" }, "bank's reference"],
  ])("is added with a warning next to %s", (_what, more, says) => {
    expect(match([row({ original: { FITID: "AB-1001" } })], [known(more)])[0]).toMatchObject({ status: "likely_duplicate", message: expect.stringContaining(says) });
  });

  it("with another bank id is a second purchase, unless the whole day is here and has no room for it", () => {
    const second = [row({ original: { FITID: "AB-1002" } })];
    expect(statuses(second, [known({ reference: "ab-1001" })])).toEqual(["likely_duplicate"]);
    expect(statuses(second, [known({ reference: "ab-1001" })], true)).toEqual(["already_saved"]);
  });

  it("counts once for each transaction, however many ways that one came in", () => {
    const one = known({ looks: [look(), look({ hash: prints([row()])[0] }), look({ description: "MADE-UP COFFEE #12" })] });
    expect(statuses([row(), row()], [one])).toEqual(["already_saved", "new"]);
  });

  it.each<[string, UploadedRow, Look["days"], string]>([
    ["the same posted day in a file with only that", posted("2026-12-11"), days("2026-12-10", "2026-12-11"), "already_saved"],
    ["the same purchase day, but posted later", both("2026-12-24", "2026-12-28"), days("2026-12-24", "2026-12-24"), "likely_duplicate"],
    ["one day that could be either of two", both("2026-12-10", "2026-12-11"), days(null, null), "likely_duplicate"],
    ["a posted day a few days after the purchase", posted("2026-12-14"), { shown: "2026-12-11", purchased: null, posted: null }, "likely_duplicate"],
    ["the same kind of file on another day", posted("2026-12-14"), days(null, "2026-12-11"), "new"],
  ])("next to %s is judged by what the days prove", (_what, one, seen, status) => {
    expect(statuses([one], [known({ days: seen.shown ? seen : { ...seen, shown: "2026-12-11" } })])).toEqual([status]);
  });

  it("is recognized by its bank id in another kind of file, but not by an id the bank gives to everything", () => {
    const here = (more = {}) => known({ reference: "ab-1001", days: days("2026-12-10", "2026-12-11"), ...more });
    expect(statuses([row({ original: { FITID: "AB-1001" } })], [here()])).toEqual(["already_saved"]);
    expect(statuses([row({ original: { FITID: "AB-1001" } })], [here(), here({ description: "City Parking" })])).toEqual(["likely_duplicate"]);
  });

  it("gets the warning ahead of a different purchase of the same amount", () => {
    expect(statuses([row({ description: "City Parking" }), row()], [known({ description: "Made-up Coffee #12" })])).toEqual(["new", "likely_duplicate"]);
  });

  it("is never skipped for a copy that was only a guess", () => {
    expect(statuses([row()], [known({ status: "already_waiting", unsure: true })])).toEqual(["likely_duplicate"]);
    expect(statuses([row()], [known({ status: "left_out_before", unsure: true })])).toEqual(["new"]);
    expect(statuses([row()], [known({ status: "left_out_before", unsure: true, hash: prints([row()])[0] })])).toEqual(["left_out_before"]);
  });

  it("is not mistaken for yesterday's when only one of the two days matches", () => {
    const today = row({ date: "2026-12-11", original: { "Transaction Date": "12/11/2026", "Post Date": "12/12/2026" } });
    const yesterday = known({ date: "2026-12-11", days: { shown: "2026-12-11", purchased: "2026-12-10", posted: "2026-12-11" } });
    expect(statuses([today], [yesterday])).not.toEqual(["already_saved"]);
  });
});
