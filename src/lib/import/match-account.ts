import type { KnownRecord, OtherRecords } from "../same-account";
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

/** The ones it could belong to by what kind of file it is. The number in it rules out an account whose name shows a different one. */
function similarAccounts(source: Source, accounts: Named[], cards: Named[]) {
  const type = source.kind === "card" ? "card" : /sav/i.test(source.label ?? "") ? "savings" : "checking";
  return !source.kind ? [] : choicesFor(source, accounts, cards).filter((choice) => {
    const shown = choice.name.match(/(\d{4})\D*$/)?.[1];
    return choice.type === type && (!shown || !source.last4 || shown === source.last4);
  });
}

/**
 * The account a file most likely belongs to, as a starting choice. Only clear matches count: a
 * wrong guess that looks right is worse than no guess.
 */
export const matchAccount = (source: Source, accounts: Named[], cards: Named[]): string =>
  namedAccount(source, accounts, cards) ?? only(similarAccounts(source, accounts, cards)) ?? "none";

/**
 * `sure` when the file names it. Otherwise these are all it could be, so an account here is no clear match either.
 * `hidden` when there's more than the records: one like it "moved" to a budget this person can't open, or it's "unknown" what the others have.
 */
export interface Elsewhere { sure: boolean; records: KnownRecord[]; hidden?: "moved" | "unknown" }
/** What a file could be for in somebody's other budgets, unless it names an account here. Null for the others when they couldn't be checked. */
export function inOtherBudget(source: Source, accounts: Named[], cards: Named[], others: OtherRecords | null): Elsewhere | null {
  if (namedAccount(source, accounts, cards)) return null;
  if (!others) return only(similarAccounts(source, accounts, cards)) ? { sure: false, records: [], hidden: "unknown" } : null;
  const of = (kind: KnownRecord["kind"]) => others.records.filter((record) => record.kind === kind).map(({ id, name, type }) => ({ id, name, account_type: type }));
  const named = namedAccount(source, of("cash"), of("cards"));
  const values = named ? [named] : similarAccounts(source, of("cash"), of("cards")).map(({ value }) => value);
  const records = others.records.filter(({ kind, id }) => (kind === "cash" && values.includes(`account-${id}`)) || (kind === "cards" && values.includes(`card-${id}`)));
  const gone = (kind: "cash" | "cards") => others.away.filter((one) => one.kind === kind).map(({ type }, id) => ({ id, name: "", account_type: type }));
  if (!named && similarAccounts(source, gone("cash"), gone("cards")).length) return { sure: false, records, hidden: "moved" };
  return records.length ? { sure: !!named, records } : null;
}
