import { describe, expect, it } from "vitest";
import { fingerprints, matchUpload, type KnownRow, type UploadedRow } from "../agents/upload-matching";

const PLACE = { kind: "account", id: 1 } as const;
const coffee: UploadedRow = { date: "2026-12-10", description: "Made-up Coffee", type: "expense", amount: 4.5, original: {} };
const row = (more: Partial<UploadedRow> = {}): UploadedRow => ({ ...coffee, ...more });
const known = (more: Partial<KnownRow> = {}): KnownRow => {
  const date = more.date ?? coffee.date;
  const description = more.description ?? coffee.description;
  return {
    id: 1, hash: null, status: "already_saved", type: "expense", amount: 4.5, date, description, merchant: null, reference: null, sameAccount: true, uploaded: true,
    days: { shown: date, purchased: null, posted: null }, descriptions: new Set([description.toLowerCase()]), ...more,
  };
};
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

  it("uses the bank's id over its wording, unless the id says nothing", () => {
    const withId = (id: string, description: string) => prints([row({ description, original: { FITID: id } })])[0];
    expect(withId("AB-1001", "Coffee")).toBe(withId("AB-1001", "COFFEE #4"));
    expect(withId("0", "Coffee")).not.toBe(withId("0", "Tea"));
  });

  it("uses the day of the purchase when the bank shows both days", () => {
    const both = prints([row({ date: "2026-12-11", original: { "Transaction Date": "12/10/2026", "Post Date": "12/11/2026" } })]);
    expect(both).toEqual(prints([row()]));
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

  it("is not mistaken for yesterday's when only one of the two days matches", () => {
    const today = row({ date: "2026-12-11", original: { "Transaction Date": "12/11/2026", "Post Date": "12/12/2026" } });
    const yesterday = known({ date: "2026-12-11", days: { shown: "2026-12-11", purchased: "2026-12-10", posted: "2026-12-11" } });
    expect(statuses([today], [yesterday])).not.toEqual(["already_saved"]);
  });
});
