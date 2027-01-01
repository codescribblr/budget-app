import { describe, expect, it } from "vitest";
import {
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
