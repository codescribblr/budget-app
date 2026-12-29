import type { KnownRecord } from "../same-account";
import type { StatementSource } from "./statement";

interface Named { id: number; name: string; account_type?: string }
const words = (text: string) => new Set(text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((word) => word.length > 2 && !/^(?:the|account|ending|credit|card|bank|my|our)$/.test(word)));

const choicesFor = (source: Pick<StatementSource, "kind">, accounts: Named[], cards: Named[]) => [
  ...accounts.map((row) => ({ value: `account-${row.id}`, name: row.name, kind: "bank" as const, type: row.account_type })),
  ...cards.map((row) => ({ value: `card-${row.id}`, name: row.name, kind: "card" as const, type: "card" })),
].filter((choice) => !source.kind || choice.kind === source.kind);
const only = (list: { value: string }[]) => list.length === 1 ? list[0].value : null;
type Source = Pick<StatementSource, "kind" | "label" | "last4" | "fileName">;

/** The one account the file itself names, by its number or its name. */
export function namedAccount(source: Source, accounts: Named[], cards: Named[]): string | null {
  const choices = choicesFor(source, accounts, cards);
  const byNumber = source.last4 ? only(choices.filter((choice) => choice.name.includes(source.last4!))) : null;
  if (byNumber) return byNumber;
  const label = words((source.label ?? "").replace(/ending in \d{4}/i, ""));
  return label.size ? only(choices.filter((choice) => { const name = words(choice.name); return name.size > 0 && [...name].every((word) => label.has(word)); })) : null;
}

/**
 * The account a file most likely belongs to, as a starting choice. Only clear matches count: a
 * wrong guess that looks right is worse than no guess.
 */
export function matchAccount(source: Source, accounts: Named[], cards: Named[]): string {
  const named = namedAccount(source, accounts, cards);
  if (named) return named;
  if (!source.kind) return "none";
  const savings = /sav/i.test(source.label ?? ""), similar = choicesFor(source, accounts, cards).filter((choice) => choice.type === (source.kind === "card" ? "card" : savings ? "savings" : "checking"));
  // The number in the file rules out an account whose name shows a different one.
  return only(similar.filter((choice) => { const shown = choice.name.match(/(\d{4})\D*$/)?.[1]; return !shown || !source.last4 || shown === source.last4; })) ?? "none";
}

/** The account in another budget that a file names, when none here does. */
export function inOtherBudget(source: Source, accounts: Named[], cards: Named[], others: KnownRecord[]): KnownRecord | null {
  if (namedAccount(source, accounts, cards)) return null;
  const value = namedAccount(source, others.filter(({ kind }) => kind === "cash"), others.filter(({ kind }) => kind === "cards"));
  return others.find(({ kind, id }) => value === `${kind === "cards" ? "card" : "account"}-${id}` && ["cash", "cards"].includes(kind)) ?? null;
}
