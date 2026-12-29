import type { WorthGroup } from "./net-worth-report";

/** One account, card, loan or asset in one budget. `bank` is there when a bank connection keeps it up to date. */
export interface KnownRecord {
  kind: WorthGroup;
  id: number;
  name: string;
  /** "checking" or "savings" for a bank account, where that was asked for. */
  type?: string;
  budget: { id: number; name: string };
  bank?: { id: string; digits: string };
}
export interface Lookalike { key: string; first: KnownRecord; second: KnownRecord }
/** What's in somebody's other budgets. `away` is what moved out of the open one to a budget they can't open. */
export interface OtherRecords { records: KnownRecord[]; away: { kind: "cash" | "cards"; type?: string }[] }

/** Words two different accounts often share. A name made only of these says nothing about which account it is. */
const COMMON = new Set("a an and the my our main new old joint primary personal business account accounts acct checking savings saving cash money bank credit debit card visa mastercard amex discover loan loans mortgage auto car truck vehicle student home house property rental investment investments brokerage retirement ira roth 401k 403b hsa fund emergency on hand 1 2 3".split(" "));
const words = (name: string) => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export function sameName(first: string, second: string): boolean {
  const [a, b] = [words(first), words(second)];
  return a.join(" ") === b.join(" ") && a.some((word) => !COMMON.has(word));
}

function looksTheSame(a: KnownRecord, b: KnownRecord): boolean {
  if (a.kind !== b.kind || a.budget.id === b.budget.id) return false;
  // Two connections settle it. The bank and last digits say more than a name does.
  if (a.bank && b.bank) return a.bank.id === b.bank.id && a.bank.digits === b.bank.digits;
  return sameName(a.name, b.name);
}

/** The same whichever one comes first, so what someone said about a pair is found again. */
export const pairKey = (a: Pick<KnownRecord, "kind" | "id">, b: Pick<KnownRecord, "kind" | "id">) =>
  [a, b].sort((x, y) => x.id - y.id).map(({ kind, id }) => `${kind}:${id}`).join("|");
export const isPairKey = (key: unknown): key is string => typeof key === "string" && /^(cash|cards|loans|assets):[1-9]\d{0,15}\|\1:[1-9]\d{0,15}$/.test(key);

/** Pairs in different budgets that may be one real account, without the ones this person said are different. */
export function lookalikes(records: KnownRecord[], different: string[]): Lookalike[] {
  const settled = new Set(different);
  return records.flatMap((first, n) => records.slice(n + 1)
    .filter((second) => looksTheSame(first, second))
    .map((second) => ({ key: pairKey(first, second), first, second })))
    .filter(({ key }) => !settled.has(key));
}
