import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readChanges,
  budgetBalance,
  reconcileAccounts,
  needsReconnect,
  ProviderError,
  hostedDestination,
  seal,
  unseal,
} from "../provider";
import { canMatchAccount } from "../account-types";
import { openBackup, restoredMappings } from "../backup";
import type { Item, Mapping, Call, BankAccount } from "../provider";
const mapping: Mapping = {
  remote: "a",
  cursor: "original",
  target: 3,
  name: "Savings",
  kind: "savings",
  mask: "1234",
};
const tx = {
  transaction_id: "t",
  account_id: "a",
  date: "2026-11-25",
  name: "Coffee",
  amount: 5,
  pending: false,
  iso_currency_code: "USD",
};
const page = (fields: Record<string, unknown> = {}) => ({
  added: [],
  modified: [],
  removed: [],
  next_cursor: "done",
  has_more: false,
  ...fields,
});
beforeEach(() => vi.stubEnv("ENCRYPTION_KEY", "4a".repeat(32)));
afterEach(() => vi.unstubAllEnvs());
describe("Plaid budget balance", () => {
  it.each([
    ["checking", 100, 150, 150],
    ["savings", 100, 80, 80],
    ["checking", 100, 0, 0],
    ["checking", 100, null, 100],
    ["checking", null, 20, 20],
    ["savings", null, null, null],
    ["credit_card", 100, 900, 100],
    ["credit_card", null, 900, null],
  ] as const)(
    "uses the right %s balance with current %s and available %s",
    (kind, current, available, expected) => {
      const balances = { current, available, limit: null, iso_currency_code: "USD" };
      expect(budgetBalance(kind, balances)).toBe(expected);
    },
  );
});
describe("Plaid transaction feed", () => {
  it("restarts the entire pagination window after a mutation and discards partial results", async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce(
        page({
          has_more: true,
          next_cursor: "mid",
          added: [{ ...tx, transaction_id: "stale" }],
        }),
      )
      .mockRejectedValueOnce(
        new ProviderError("TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"),
      )
      .mockResolvedValueOnce(
        page({
          added: [tx, { ...tx, transaction_id: "pending", pending: true }],
        }),
      );
    const result = await readChanges(call, "token", "item", mapping);
    expect(call.mock.calls.map((c) => c[1].cursor)).toEqual([
      "original",
      "mid",
      "original",
    ]);
    expect(result.posted).toHaveLength(1);
    expect(result.removed).toHaveLength(1);
    expect(result.cursor).toBe("done");
  });
  it("applies corrections and removals discretely across pages", async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce(
        page({
          has_more: true,
          next_cursor: "mid",
          added: [tx, { ...tx, transaction_id: "second" }],
        }),
      )
      .mockResolvedValueOnce(
        page({
          modified: [{ ...tx, amount: -3 }],
          removed: [{ transaction_id: "second" }],
        }),
      );
    const r = await readChanges(call, "token", "item", mapping);
    expect(r.posted.map((t) => t.amount)).toEqual([-3]);
    expect(r.removed).toHaveLength(1);
  });
  it("rejects wrong account or unsupported currency without advancing the saved cursor", async () => {
    for (const bad of [{ account_id: "other" }, { iso_currency_code: "CAD" }]) {
      await expect(
        readChanges(
          vi.fn().mockResolvedValue(page({ added: [{ ...tx, ...bad }] })),
          "token",
          "item",
          mapping,
        ),
      ).rejects.toThrow();
      expect(mapping.cursor).toBe("original");
    }
  });
  it("allows a cash account to be saved under either deposit type and keeps the match on refresh", () => {
    expect(canMatchAccount("checking", "savings")).toBe(true);
    expect(canMatchAccount("savings", "checking")).toBe(true);
    expect(canMatchAccount("checking", "credit_card")).toBe(false);
    expect(canMatchAccount("credit_card", "savings")).toBe(false);
    const cash = {
      account_id: mapping.remote,
      type: "depository",
      subtype: "checking",
      name: "Vacation Cash",
      mask: "1234",
      balances: { iso_currency_code: "USD" },
    } as BankAccount;
    const matched: Mapping = {
      ...mapping,
      kind: "savings",
      sourceKind: "checking",
    };
    expect(reconcileAccounts([matched], [cash])).toEqual([
      { ...matched, name: cash.name },
    ]);
    expect(
      reconcileAccounts(
        [matched],
        [{ ...cash, type: "credit", subtype: "credit card" }],
      ),
    ).toEqual([matched]);
  });
  it("keeps existing destinations and leaves additional accounts unmapped", () => {
    const accounts = [
      {
        account_id: "new",
        type: "credit",
        subtype: "credit card",
        name: "Gold",
        mask: "4234",
        balances: { iso_currency_code: "USD" },
      },
      {
        account_id: "broker",
        type: "investment",
        subtype: "brokerage",
        balances: { iso_currency_code: "USD" },
      },
    ] as BankAccount[];
    const result = reconcileAccounts([mapping], accounts);
    expect(result.map((m) => m.target)).toEqual([3, null]);
  });
});
describe("connection recovery", () => {
  it("keeps transient bank outages separate from credential and consent failures", () => {
    for (const c of [
      "ITEM_LOGIN_REQUIRED",
      "ITEM_LOCKED",
      "USER_PERMISSION_REVOKED",
      "ACCOUNT_MISSING",
      "CONSENT_EXPIRING",
    ])
      expect(needsReconnect(c)).toBe(true);
    for (const c of [
      "INSTITUTION_DOWN",
      "PRODUCT_NOT_READY",
      "RATE_LIMIT_EXCEEDED",
    ])
      expect(needsReconnect(c)).toBe(false);
  });
  it("accepts only the official hosted sign-in origin", () => {
    expect(hostedDestination("https://secure.plaid.com/link")).toContain(
      "secure.plaid.com",
    );
    for (const url of [
      "https://secure.plaid.com.example.com",
      "http://secure.plaid.com",
      "https://user:pwd@secure.plaid.com",
    ])
      expect(() => hostedDestination(url)).toThrow();
  });
  it("recovers the same token and cursor only for the original owner and budget", () => {
    const item = {
      account_id: 1,
      mappings: [
        mapping,
        { ...mapping, kind: "credit_card", target: 4, holdBalance: true },
      ],
    } as Item;
    const secret = seal("plaid-item:1:id", "private-test-token");
    const cipher = seal("plaid-recovery-v1:1:owner", {
      version: 1,
      owner: "owner",
      credentials: "sealed client",
      items: [{ ...item, access_secret: secret }],
    });
    const saved = openBackup(1, "owner", [cipher])!;
    expect(unseal("plaid-item:1:id", saved.items[0].access_secret)).toBe(
      "private-test-token",
    );
    expect(
      restoredMappings(item, new Map([[3, 30]]), new Map([[4, 40]])),
    ).toMatchObject([
      { target: 30, cursor: "original" },
      { target: 40, holdBalance: true },
    ]);
    // Left out of the restore, such as one that's in another budget now.
    expect(restoredMappings(item, new Map(), new Map([[4, 40]]))).toMatchObject([
      { target: null, excluded: true, cursor: null },
      { target: 40 },
    ]);
    expect(() => openBackup(2, "owner", [cipher])).toThrow();
    expect(() => openBackup(1, "other", [cipher])).toThrow();
    expect(() => openBackup(1, "owner", [cipher.slice(0, -8)])).toThrow();
    expect(openBackup(1, "owner", [])).toBeNull();
  });
});
