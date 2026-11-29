import { describe, expect, it } from "vitest";
import { plaidAccountLabel } from "../account-label";

describe("Plaid account labels", () => {
  it("repairs the Wells Fargo product mark in previously saved names with the suffix already included", () => {
    const account = {
      name: "Way2Save\uFFFD\uFFFD Savings ...1234",
      mask: "1234",
    };
    expect(plaidAccountLabel("Wells Fargo", account)).toBe(
      "Way2Save® Savings ...1234",
    );
    expect(account.name).toContain("\uFFFD");
  });

  it("keeps a valid product mark and includes a separate mask once", () => {
    expect(
      plaidAccountLabel("Wells Fargo", {
        name: "Way2Save® Savings",
        mask: "1234",
      }),
    ).toBe("Way2Save® Savings ••1234");
  });

  it("preserves other product names and banks’ labels", () => {
    expect(
      plaidAccountLabel("Wells Fargo", {
        name: "Bus Market Rate Savings ...1234",
        mask: "1234",
      }),
    ).toBe("Bus Market Rate Savings ...1234");
    const unrelated = { name: "Way2Save\uFFFD Savings", mask: null };
    expect(plaidAccountLabel("Other Bank", unrelated)).toBe(unrelated.name);
  });
});
