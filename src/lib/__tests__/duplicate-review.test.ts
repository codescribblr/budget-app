import { describe, expect, it } from "vitest";
import {
  scanDuplicates,
  queuedDuplicateMatches,
  type ScanEntry,
  type ImportEvidence,
} from "../duplicate-review";
function entry(id: number, patch: Partial<ScanEntry> = {}): ScanEntry {
  return {
    id,
    revision: String(id),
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
function imported(
  source: string,
  raw: Record<string, unknown> = {},
  hash = source,
): ImportEvidence {
  return { source_identifier: source, hash, originalRow: raw };
}
const pairs = (...rows: ScanEntry[]) => scanDuplicates(rows, []).pairs;
describe("posted transaction duplicate review", () => {
  it.each([
    { account_id: 2 },
    { account_id: null, credit_card_id: 1 },
    { account_id: null },
    { transaction_type: "income" as const },
    { total_amount: 28.96 },
    { description: "East Pier Florist" },
    { date: "2026-12-01", description: "PENDING North Pier Books" },
  ])("excludes incompatible entries %o", (patch) =>
    expect(pairs(entry(1), entry(2, patch))).toHaveLength(0),
  );
  it("skips unassigned and non-identifying descriptions", () => {
    expect(
      scanDuplicates(
        [entry(1, { account_id: null }), entry(2, { account_id: null })],
        [],
      ),
    ).toMatchObject({ unassigned: 2, pairs: [] });
    expect(
      pairs(
        entry(1, { description: "DEBIT CARD 1234" }),
        entry(2, { description: "DEBIT CARD 1234" }),
      ),
    ).toEqual([]);
  });
  it("recognizes pending on Wednesday and settlement the following Monday", () => {
    const a = entry(1, { description: "PENDING North Pier Books" });
    const b = entry(2, {
      date: "2026-11-30",
      description: "POS NORTH PIER BOOKS",
    });
    expect(pairs(a, b)[0]).toMatchObject({
      strength: "Strong match",
      suggestedId: 2,
    });
    expect(pairs(a, { ...b, date: "2026-12-01" })).toEqual([]);
  });
  it("uses import authorization dates and bank merchant names when descriptions differ", () => {
    const a = entry(1, {
      description: "NP BOOKS *0198",
      imports: [{ ...imported("Wednesday"), merchant: "North Pier Books" }],
    });
    const b = entry(2, {
      date: "2026-11-30",
      description: "NORTH PIER BOOKSHOP",
      imports: [
        {
          ...imported("Monday", { authorized_date: "2026-11-25" }),
          merchant: "North Pier Books",
        },
      ],
    });
    expect(pairs(a, b)[0]).toMatchObject({
      strength: "Strong match",
      suggestedId: 2,
    });
  });
  it("shows a cross-weekend possible match from separate files, and skips ordinary recurring visits", () => {
    const a = entry(1, { imports: [imported("wednesday.csv")] });
    const b = entry(2, {
      date: "2026-11-30",
      imports: [imported("monday.csv")],
    });
    expect(pairs(a, b)[0].strength).toBe("Possible match");
    expect(pairs(a, { ...b, imports: a.imports })).toEqual([]);
    expect(pairs(a, { ...b, date: "2026-11-27" })).toEqual([]);
    expect(
      pairs(
        a,
        b,
        entry(3, { date: "2026-11-29", imports: [imported("sunday.csv")] }),
      ),
    ).toEqual([]);
  });
  it("respects separate bank IDs, genuine repeats on a statement, and intentional separate imports", () => {
    const a = entry(1, { imports: [imported("one", { FITID: "BANK1001" })] });
    expect(
      pairs(a, entry(2, { imports: [imported("two", { FITID: "BANK1002" })] })),
    ).toEqual([]);
    expect(
      pairs(
        entry(1, { imports: [imported("one")] }),
        entry(2, { imports: [imported("one", {}, "two")] }),
      ),
    ).toEqual([]);
    expect(
      pairs(
        a,
        entry(2, {
          imports: [
            imported("two", { FITID: "BANK1001" }, "one:separate:queued-12"),
          ],
        }),
      ),
    ).toEqual([]);
  });
  it("finds a matching bank reference despite renamed descriptions, without exposing references", () => {
    const data = [
      entry(1, { imports: [imported("one", { FITID: "BANK1001" })] }),
      entry(2, {
        description: "N.P. Books",
        imports: [imported("two", { FITID: "BANK1001" })],
      }),
    ];
    expect(pairs(...data)[0].strength).toBe("Strong match");
    expect(JSON.stringify(pairs(...data))).not.toContain("BANK1001");
    expect(scanDuplicates(data, [[9, 1, 2]]).pairs).toEqual([]);
  });
  it("keeps distinct Plaid posted IDs separate and prefers a uniquely supported pending match", () => {
    expect(
      pairs(
        entry(1, { imports: [imported("a", {}, "plaid:1")] }),
        entry(2, { imports: [imported("b", {}, "plaid:2")] }),
      ),
    ).toEqual([]);
    const candidates = pairs(
      entry(1, { description: "PENDING North Pier Books" }),
      entry(2, { date: "2026-11-30" }),
      entry(3, { date: "2026-11-30" }),
    );
    expect(candidates).toEqual([]);
  });
});

describe("queue versus ledger", () => {
  const q = { ...entry(1, { date: "2026-11-30" }), ignored: [] as number[] };
  const posted = entry(1, { description: "Pending North Pier Books" });
  it("compares independent IDs and keeps confidence and reason on the queued row", () => {
    const match = queuedDuplicateMatches([q], [posted])["queued-1"];
    expect(match.revision).toBe(q.revision);
    expect(match.matches[0]).toMatchObject({
      strength: "Strong match",
      entry: { id: 1 },
      reason: expect.stringContaining("pending"),
    });
    expect(
      queuedDuplicateMatches(
        [q],
        [{ ...posted, date: q.date, description: q.description }],
      )["queued-1"].matches[0].strength,
    ).toBe("Possible match");
  });
  it("excludes other accounts, transfer legs, dismissed pairs, linked hashes and unassigned rows", () => {
    expect(
      queuedDuplicateMatches(
        [q],
        [
          { ...posted, account_id: 2 },
          { ...posted, credit_card_id: 2 },
          { ...posted, transaction_type: "income" },
          { ...posted, account_id: null, credit_card_id: 1 },
        ],
      ),
    ).toEqual({});
    expect(queuedDuplicateMatches([{ ...q, ignored: [1] }], [posted])).toEqual(
      {},
    );
    expect(
      queuedDuplicateMatches([{ ...q, account_id: null }], [posted]),
    ).toEqual({});
    const imports = [imported("same-source")];
    expect(
      queuedDuplicateMatches([{ ...q, imports }], [{ ...posted, imports }]),
    ).toEqual({});
  });
});
