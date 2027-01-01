import { describe, expect, it } from "vitest";
import {
  findDuplicateGroups,
  mergeImpact,
  mergedDetails,
  type GroupEntry,
} from "../duplicate-groups";
import type { ImportEvidence, ScanEntry } from "../duplicate-review";

function entry(id: number, patch: Partial<ScanEntry> = {}): ScanEntry {
  return {
    id,
    revision: `r${id}`,
    created_at: "2026-11-24T12:00:00Z",
    sources: [],
    date: "2026-11-25",
    description: "North Pier Books",
    total_amount: 28.95,
    transaction_type: "expense",
    account_id: 1,
    credit_card_id: null,
    merchant_group_id: null,
    merchant_override_id: null,
    is_historical: false,
    account: "Checking",
    envelopes: [],
    tags: [],
    imports: [],
    ...patch,
  };
}
const imported = (
  source: string,
  row: Record<string, unknown> = {},
  more: Partial<ImportEvidence> = {},
): Pick<ScanEntry, "imports"> => ({
  imports: [
    { source_identifier: source, hash: `${source}-${Math.random()}`, originalRow: row, ...more },
  ],
});
const find = (...rows: ScanEntry[]) => findDuplicateGroups(rows, []).groups;
/** "likely 1+2, possible 3+4" */
const says = (...rows: ScanEntry[]) =>
  find(...rows)
    .map((g) => `${g.likelihood} ${g.entries.map((e) => e.id).sort((a, b) => a - b).join("+")}`)
    .join(", ");

describe("how sure the finder is", () => {
  const typed = entry(1);
  const bank = (id: number, patch: Partial<ScanEntry> = {}, file = "one.csv") =>
    entry(id, { ...imported(file), ...patch });

  it.each<[string, ScanEntry[], string]>([
    ["typed in, then imported on the same day", [typed, bank(2)], "likely 1+2"],
    ["typed in, and the bank dated it a day later", [typed, bank(2, { date: "2026-11-26" })], "likely 1+2"],
    ["the bank's date is before the typed one", [bank(1), entry(2, { date: "2026-11-26" })], "possible 1+2"],
    ["typed in, and the bank took three days", [typed, bank(2, { date: "2026-11-28" })], "possible 1+2"],
    ["typed in, and nothing for six days", [typed, bank(2, { date: "2026-12-01" })], ""],
    ["two files with the same row", [bank(1), bank(2, {}, "two.csv")], "likely 1+2"],
    ["two rows of one file", [bank(1), bank(2)], ""],
    ["two files, a day apart", [bank(1), bank(2, { date: "2026-11-26" }, "two.csv")], "possible 1+2"],
    ["two files, a weekend between", [bank(1), bank(2, { date: "2026-11-30" }, "two.csv")], "possible 1+2"],
    ["two files, two weekdays apart", [bank(1, { date: "2026-11-23" }), bank(2, {}, "two.csv")], ""],
    ["both typed in on one day", [typed, entry(2)], "possible 1+2"],
    ["both typed in, a day apart", [typed, entry(2, { date: "2026-11-26" })], ""],
    ["another amount", [typed, bank(2, { total_amount: 28.96 })], ""],
    ["money in and money out", [typed, bank(2, { transaction_type: "income" })], ""],
  ])("%s", (_, rows, wanted) => expect(says(...rows)).toBe(wanted));

  it("matches a name somebody typed with what the bank calls it", () => {
    const shop = bank(2, { description: "SQ *HARBOR CAFE 118 DENVER CO" });
    expect(says(entry(1, { description: "Harbor cafe" }), shop)).toBe("likely 1+2");
    expect(says(entry(1, { description: "lunch", merchant_group_id: 4 }), { ...shop, merchant_group_id: 4 })).toBe("likely 1+2");
    // Nothing in the name, but few purchases share an amount like this one.
    expect(says(entry(1, { description: "lunch" }), shop)).toBe("possible 1+2");
    expect(says(entry(1, { description: "lunch", total_amount: 20 }), { ...shop, total_amount: 20 })).toBe("weak 1+2");
    expect(says(entry(1, { description: "lunch" }), entry(2, { description: "parking" }))).toBe("");
  });

  it("looks at entries without an account", () => {
    expect(says(entry(1, { account_id: null }), bank(2))).toBe("likely 1+2");
    expect(says(entry(1, { account_id: null }), entry(2, { account_id: null }))).toBe("possible 1+2");
  });

  it("looks across accounts, and never calls that likely", () => {
    const elsewhere = { account_id: null, credit_card_id: 1 };
    expect(says(bank(1), bank(2, elsewhere, "two.csv"))).toBe("possible 1+2");
    expect(says(typed, bank(2, elsewhere))).toBe("possible 1+2");
    expect(says(bank(1), bank(2, { ...elsewhere, date: "2026-11-27" }, "two.csv"))).toBe("");
    expect(says(bank(1), bank(2, { ...elsewhere, description: "Blue Door Market" }, "two.csv"))).toBe("weak 1+2");
    expect(find(bank(1), bank(2, elsewhere, "two.csv"))[0].reasons[0]).toContain("different accounts");
  });

  it("leaves money that moves between accounts alone", () => {
    const savings = { account_id: 2 };
    expect(says(bank(1, { description: "Online transfer 44" }), bank(2, { ...savings, description: "Online transfer 44" }, "two.csv"))).toBe("");
    expect(says(bank(1, { description: "VISA CARD PAYMENT" }), bank(2, { ...savings, description: "VISA CARD PAYMENT" }, "two.csv"))).toBe("");
    expect(says(bank(1, { system: true }), bank(2, savings, "two.csv"))).toBe("");
    // The two sides of one transfer go in opposite directions.
    expect(says(bank(1, { description: "Transfer" }), bank(2, { ...savings, description: "Transfer", transaction_type: "income" }, "two.csv"))).toBe("");
  });

  it("knows a pending charge from the one that went through", () => {
    const pending = bank(1, { description: "PENDING North Pier Books" });
    const posted = bank(2, { date: "2026-11-30", description: "POS NORTH PIER BOOKS" }, "two.csv");
    const [group] = find(pending, posted);
    expect(group).toMatchObject({ likelihood: "likely", keep: 2 });
    expect(group.reasons[0]).toContain("pending");
    expect(says(pending, { ...posted, date: "2026-12-01" })).toBe("");
    // A new pending charge after one that's finished is a new purchase.
    expect(says(bank(1), bank(2, { date: "2026-11-26", description: "PENDING North Pier Books" }, "two.csv"))).toBe("");
  });

  it("uses the day the bank approved it when the names differ", () => {
    const a = entry(1, { description: "NP BOOKS *0198", ...imported("one.csv", {}, { merchant: "North Pier Books" }) });
    const b = entry(2, { date: "2026-11-30", description: "NORTH PIER BOOKSHOP", ...imported("two.csv", { authorized_date: "2026-11-25" }, { merchant: "North Pier Books" }) });
    expect(says(a, b)).toBe("likely 1+2");
  });

  it("trusts bank references both ways, and never sends one to the page", () => {
    const one = bank(1, imported("one.csv", { FITID: "BANK1001" }));
    const renamed = entry(2, { description: "N.P. Books", ...imported("two.csv", { FITID: "BANK1001" }) });
    expect(says(one, renamed)).toBe("likely 1+2");
    expect(says(one, { ...renamed, account_id: 2, description: "Something else" })).toBe("possible 1+2");
    expect(says(one, { ...bank(2), ...imported("two.csv", { FITID: "BANK1002" }) })).toBe("");
    const sent = JSON.stringify(find(one, renamed));
    expect(sent).not.toContain("BANK1001");
    expect(sent).not.toContain("imports");
  });

  it("remembers what somebody already said", () => {
    expect(findDuplicateGroups([typed, bank(2)], [[9, 1, 2]]).groups).toEqual([]);
    const once = bank(1, imported("one.csv", {}, { hash: "row" }));
    const again = entry(2, imported("two.csv", {}, { hash: "row:separate:queued-12" }));
    expect(says(once, again)).toBe("");
  });

  it("tells a file name that's used again from one file", () => {
    const at = (time: string) => imported("transactions.csv", {}, { import_date: time });
    expect(says(entry(1, at("2026-11-26T10:00:00Z")), entry(2, at("2026-11-26T10:04:00Z")))).toBe("");
    expect(says(entry(1, at("2026-11-26T10:00:00Z")), entry(2, at("2026-12-03T10:00:00Z")))).toBe("likely 1+2");
    const batch = (time: string) => imported("Automatic Import - Batch 7", {}, { import_date: time });
    expect(says(entry(1, batch("2026-11-26T10:00:00Z")), entry(2, batch("2026-12-03T10:00:00Z")))).toBe("");
  });
});

describe("every copy at once", () => {
  const typed = (id: number, patch: Partial<ScanEntry> = {}) => entry(id, patch);
  const from = (file: string, id: number, patch: Partial<ScanEntry> = {}) =>
    entry(id, { ...imported(file), ...patch });

  it("puts three copies in one group", () => {
    const [group] = find(typed(1), from("one.csv", 2), from("two.csv", 3));
    expect(group).toMatchObject({ likelihood: "likely", keep: 2 });
    expect(group.entries.map((e) => e.id)).toEqual([1, 2, 3]);
    // Typed on Wednesday, pending the same day, and posted on Friday.
    expect(
      says(typed(1), from("one.csv", 2, { description: "PENDING North Pier Books" }), from("two.csv", 3, { date: "2026-11-27" })),
    ).toBe("likely 1+2+3");
  });
  it("keeps two real purchases that were each typed in and imported as two pairs", () => {
    expect(says(typed(1), typed(2), from("one.csv", 3), from("one.csv", 4))).toBe("likely 2+4, likely 1+3");
  });
  it("isn't sure when two were typed in and the bank only has one", () => {
    expect(says(typed(1), typed(2), from("one.csv", 3))).toBe("possible 1+2+3");
  });
  it("doesn't add a doubtful one to a sure group", () => {
    const copies = [typed(1), from("one.csv", 2)];
    expect(says(...copies, from("two.csv", 3, { account_id: 2 }))).toBe("likely 1+2");
  });
  it("only makes pairs from an amount", () => {
    const unnamed = [1, 2, 3].map((id) =>
      from(`${id}.csv`, id, { account_id: id, description: `Shop ${"abc"[id - 1].repeat(4)}` }),
    );
    expect(says(...unnamed)).toBe("weak 1+2");
  });
  it("leaves out a far match when more than one fits", () => {
    const later = (id: number) => from("one.csv", id, { date: "2026-11-28" });
    expect(says(typed(1), later(2))).toBe("possible 1+2");
    expect(says(typed(1), later(2), later(3))).toBe("");
  });
  it("splits up when one of them was already kept as separate", () => {
    const rows = [typed(1), from("one.csv", 2), from("two.csv", 3)];
    expect(findDuplicateGroups(rows, [[1, 3]]).groups.map((g) => g.entries.map((e) => e.id))).toEqual([[1, 2]]);
  });
  it("shows the surest first and a round amount last", () => {
    const weak = (id: number, amount: number) => [
      from(`a${id}.csv`, id, { total_amount: amount, description: "Aaaa" }),
      from(`b${id}.csv`, id + 1, { total_amount: amount, account_id: 2, description: "Bbbb" }),
    ];
    expect(says(...weak(10, 20), ...weak(20, 18.42), typed(1), typed(2), typed(3, { total_amount: 5 }), from("one.csv", 4, { total_amount: 5 })))
      .toBe("likely 3+4, possible 1+2, weak 20+21, weak 10+11");
  });
});

describe("the one that stays", () => {
  const part = (category_id: number, amount: number, ...tag_ids: number[]) => ({ category_id, amount, tag_ids, name: `E${category_id}` });
  const copy = (id: number, patch: Partial<GroupEntry> = {}): GroupEntry => {
    const { imports: _, account_id: __, credit_card_id: ___, merchant_group_id: ____, merchant_override_id: _____, ...rest } = entry(id);
    return { ...rest, total_amount: 40, imported: false, pending: false, hasAccount: true, hasMerchant: true, splits: [part(1, 40)], ...patch };
  };
  const categories = [
    { id: 1, name: "Food", is_system: false },
    { id: 2, name: "Fun", is_system: false },
    { id: 9, name: "Transfer", is_system: true },
  ];
  it("gets what it's missing from the others", () => {
    const bank = copy(2, { imported: true, splits: [], hasMerchant: false, description: "HARBOR CAFE 118" });
    const typed = copy(1, { hasAccount: false });
    expect(mergedDetails([typed, bank], 2)).toEqual({
      description: "HARBOR CAFE 118",
      date: "2026-11-25",
      is_historical: false,
      merchantEntry: 1,
      accountEntry: 2,
      splits: [{ category_id: 1, amount: 40, tag_ids: [] }],
    });
  });
  it("keeps every part's tags, and prefers an envelope that money came from", () => {
    const old = copy(1, { is_historical: true, splits: [part(2, 40)] });
    const live = copy(2, { splits: [part(1, 25, 7), part(2, 15)] });
    const other = copy(3, { splits: [part(1, 25, 8), part(2, 15, 9)] });
    const details = mergedDetails([old, live, other], 1);
    expect(details.is_historical).toBe(false);
    expect(details.splits).toEqual([
      { category_id: 1, amount: 25, tag_ids: [7, 8] },
      { category_id: 2, amount: 15, tag_ids: [9] },
    ]);
    expect(mergedDetails([old, { ...live, is_historical: true }], 1)).toMatchObject({ is_historical: true, splits: [{ category_id: 2 }] });
  });
  it("counts the money once", () => {
    const three = [copy(1), copy(2), copy(3, { splits: [part(1, 25), part(2, 15)] })];
    expect(mergeImpact(three, mergedDetails(three, 1), categories)).toEqual([
      { id: 1, name: "Food", amount: 65 },
      { id: 2, name: "Fun", amount: 15 },
    ]);
    const deposits = three.slice(0, 2).map((e) => ({ ...e, transaction_type: "income" as const }));
    expect(mergeImpact(deposits, mergedDetails(deposits, 1), categories)).toEqual([{ id: 1, name: "Food", amount: -40 }]);
  });
  it("changes nothing for older spending, and never shows system envelopes", () => {
    const old = [copy(1, { is_historical: true }), copy(2, { is_historical: true })];
    expect(mergeImpact(old, mergedDetails(old, 1), categories)).toEqual([]);
    // Only the one that counted in the budget took money, and it still does.
    const mixed = [copy(1, { is_historical: true }), copy(2)];
    expect(mergeImpact(mixed, mergedDetails(mixed, 1), categories)).toEqual([]);
    const moved = [copy(1, { splits: [part(9, 40)] }), copy(2, { splits: [part(9, 40)] })];
    expect(mergeImpact(moved, mergedDetails(moved, 1), categories)).toEqual([]);
  });
});
