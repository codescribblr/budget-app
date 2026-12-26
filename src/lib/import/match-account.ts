import type { StatementSource } from "./statement";

interface Named { id: number; name: string; account_type?: string }
const words = (text: string) => new Set(text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((word) => word.length > 2 && !/^(?:the|account|ending|credit|card|bank|my|our)$/.test(word)));

/**
 * The account a file most likely belongs to, as a starting choice. Only clear matches count: a
 * wrong guess that looks right is worse than no guess.
 */
export function matchAccount(source: Pick<StatementSource, "kind" | "label" | "last4" | "fileName">, accounts: Named[], cards: Named[]): string {
  const choices = [
    ...accounts.map((row) => ({ value: `account-${row.id}`, name: row.name, kind: "bank" as const, type: row.account_type })),
    ...cards.map((row) => ({ value: `card-${row.id}`, name: row.name, kind: "card" as const, type: "card" })),
  ].filter((choice) => !source.kind || choice.kind === source.kind);
  const only = (list: typeof choices) => list.length === 1 ? list[0].value : null;
  const byNumber = source.last4 ? only(choices.filter((choice) => choice.name.includes(source.last4!))) : null;
  if (byNumber) return byNumber;
  const label = words((source.label ?? "").replace(/ending in \d{4}/i, ""));
  const byName = label.size ? only(choices.filter((choice) => { const name = words(choice.name); return name.size > 0 && [...name].every((word) => label.has(word)); })) : null;
  if (byName) return byName;
  if (!source.kind) return "none";
  const savings = /sav/i.test(source.label ?? ""), similar = choices.filter((choice) => choice.type === (source.kind === "card" ? "card" : savings ? "savings" : "checking"));
  // The number in the file rules out an account whose name shows a different one.
  return only(similar.filter((choice) => { const shown = choice.name.match(/(\d{4})\D*$/)?.[1]; return !shown || !source.last4 || shown === source.last4; })) ?? "none";
}
