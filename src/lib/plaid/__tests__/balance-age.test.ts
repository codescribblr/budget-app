import { expect, it } from "vitest";
import { staleBalances } from "../balance-age";

const now = Date.parse("2026-12-24T12:00:00Z");
const old = "2026-12-21T15:00:00Z";
const recent = "2026-12-24T05:00:00Z";
const dated = (asOf: string) => ({
  target: 1,
  balanceSnapshot: { amount: 1, asOf },
});
const undated = (since?: string) => ({
  target: 2,
  balanceSnapshot: { amount: 1, asOf: null, since },
});

it("flags balances only after more than two days", () => {
  const edge = dated("2026-12-22T12:00:00Z");
  expect(staleBalances([edge], now)).toEqual([]);
  expect(staleBalances([edge], now + 1)).toEqual([edge]);
});
it("flags one old dated balance beside a recent one", () => {
  const stale = dated(old);
  expect(staleBalances([stale, dated(recent)], now)).toEqual([stale]);
});
it("treats an unchanged undated balance as quiet while the bank is updating", () => {
  const quiet = undated(old);
  expect(staleBalances([quiet, undated(recent)], now)).toEqual([]);
  expect(staleBalances([quiet, undated(old)], now)).toHaveLength(2);
});
it("ignores excluded, paused and never-synced accounts", () => {
  expect(
    staleBalances(
      [
        { ...dated(old), target: null },
        { ...dated(old), holdBalance: true },
        { target: 3 },
        undated(),
      ],
      now,
    ),
  ).toEqual([]);
});
