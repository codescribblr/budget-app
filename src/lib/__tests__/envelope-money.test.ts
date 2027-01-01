import { describe, expect, it } from "vitest";
import { adjustmentPreview, transferPreview } from "../envelope-money";

const short = { id: 1, current_balance: -20.11, revision: "1a" };
const source = { id: 2, current_balance: 55.92, revision: "2b" };

describe("envelope adjustments", () => {
  it("covers the exact shortfall even when Available to save starts below zero", () => {
    const preview = adjustmentPreview(short, "0.00", -0.1 - 0.2);
    expect(preview).toEqual({
      balance: 0,
      change: 20.11,
      after: -20.41,
      request: {
        url: "/api/categories/1",
        method: "PATCH",
        body: { current_balance: 0, expectedRevision: "1a", expectedAvailable: -0.3 },
      },
    });
  });
  it("releases the exact difference into savings and accepts a negative balance", () => {
    expect(adjustmentPreview(source, "-0.01", 11.07)).toMatchObject({
      balance: -0.01,
      change: -55.93,
      after: 67,
    });
  });
  it.each(["", "-20.11", ".001", "1e2", "3.321", "-100000000"])("cannot submit %j", (input) => {
    expect(adjustmentPreview(short, input, 0).request).toBeNull();
  });
  it("requires both a reviewed envelope revision and a savings amount", () => {
    expect(adjustmentPreview({ ...short, revision: undefined }, "0", 100).request).toBeNull();
    expect(adjustmentPreview(short, "0", NaN).request).toBeNull();
  });
});

describe("envelope transfers", () => {
  it("previews both cents-exact balances and guards both sides", () => {
    expect(transferPreview(source, short, "20.11")).toMatchObject({
      fromAfter: 35.81,
      toAfter: 0,
      request: {
        url: "/api/transfers/envelopes",
        method: "POST",
        body: {
          fromCategoryId: 2,
          toCategoryId: 1,
          amount: 20.11,
          expectedRevisions: { 1: "1a", 2: "2b" },
        },
      },
    });
  });
  it("requires different, reviewed envelopes with enough to move", () => {
    for (const amount of ["", "-1", "0", "20.111", "55.93"]) {
      expect(transferPreview(source, short, amount).request).toBeNull();
    }
    expect(transferPreview(source, source, "1").request).toBeNull();
    expect(transferPreview(undefined, short, "1").request).toBeNull();
    expect(transferPreview(source, { ...short, revision: undefined }, "1").request).toBeNull();
    expect(transferPreview(source, short, "55.92").fromAfter).toBe(0);
  });
});
