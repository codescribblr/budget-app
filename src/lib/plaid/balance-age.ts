export interface BalanceSnapshot {
  amount: number;
  /** When Plaid says it last read this balance from the bank. */
  asOf: string | null;
  /** When Plaid gives no time: when this amount first reached the app. */
  since?: string;
}
interface MatchedBalance {
  target: number | null;
  holdBalance?: boolean;
  balanceSnapshot?: BalanceSnapshot;
}
const STALE_AFTER = 2 * 86400_000;

export const balanceTime = (snapshot?: BalanceSnapshot) =>
  Date.parse(snapshot?.asOf ?? snapshot?.since ?? "");

/** Matched accounts whose bank balance has gone more than two days without an update. */
export function staleBalances<T extends MatchedBalance>(
  mappings: T[],
  now: number,
): T[] {
  const matched = mappings.filter((m) => m.target !== null);
  const old = (m: T) => now - balanceTime(m.balanceSnapshot) > STALE_AFTER;
  // Plaid reads all of a bank's accounts together. An undated balance that hasn't
  // changed is just quiet if another account at the same bank updated recently.
  const bankIsQuiet = !matched.some(
    (m) => Number.isFinite(balanceTime(m.balanceSnapshot)) && !old(m),
  );
  return matched.filter(
    (m) =>
      !m.holdBalance && old(m) && (!!m.balanceSnapshot?.asOf || bankIsQuiet),
  );
}
