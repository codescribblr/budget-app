/** What the pages and the server share about moving accounts to another budget. The move itself is in migration 198. */

export const moveKinds = ["accounts", "cards", "loans", "assets", "envelopes", "income", "checks"] as const;
export type MoveKind = (typeof moveKinds)[number];
/** Ids by kind. "transactions" are ones with no account that are split between envelopes on both sides. */
export type Picks = Record<MoveKind | "transactions", number[]>;

/** `amount` is what's in it, what it owes, or for income what it brings in each year. */
export interface MoveItem { id: number; name: string; amount: number }
export interface MoveOptions extends Record<"assets" | "checks", MoveItem[]> {
  accounts: (MoveItem & { counted: boolean })[];
  cards: (MoveItem & { counted: boolean })[];
  loans: (MoveItem & { asset: number | null })[];
  income: (MoveItem & { asset: number | null })[];
  envelopes: (MoveItem & { archived: boolean })[];
  /** How many transactions each envelope has with each account or card. `recent` is the last 12 months. */
  usage: { envelope: number; account: number | null; card: number | null; ever: number; recent: number }[];
}

export interface BudgetSums { accounts: number; cards: number; loans: number; assets: number; netWorth: number; available: number }
interface Side { id: number; name: string; before: BudgetSums; after: BudgetSums }
export interface MoveResult {
  from: Side;
  to: Side;
  moved: Record<MoveKind, MoveItem[]> & { goals: { id: number; name: string }[] };
  transactions: number;
  recurring: number;
  /** Purchases that look like ones the other budget already has. */
  already: number;
  /** Envelopes made so a purchase keeps the name of the one it was in. */
  copies: { to?: string[]; from?: string[] };
  sameNames: string[];
  emails: { name: string; moved: boolean }[];
  /** Bank connections that stop bringing these accounts in. `left` is how many of their accounts stay. */
  banks: { name: string; accounts: string[]; left: number }[];
  tools: string[];
  check: string;
}
export type LooseReason =
  | { why: "purchases"; count: number; of: number; last: string }
  | { why: "envelopes"; count: number; with: string[]; last: string }
  | { why: "split"; count: number; ids: number[]; last: string }
  | { why: "goal" | "funding" | "property"; with: string[] };
/** Something staying that what's moving is tied to. */
export interface LooseEnd { kind: MoveKind | "transactions"; id: number | null; name: string | null; amount: number | null; reasons: LooseReason[] }

/** What the check page needs that only this person's settings know. */
export interface MoveNotes {
  /** Emails of people who can open one of the two budgets and not the other. */
  loseSight: string[];
  gainSight: string[];
  /** Whether each budget counts for this person. */
  counts: Record<"from" | "to", { netWorth: boolean; retirement: boolean }>;
  /** Whether a key or an AI app can read the budget these are leaving, and not the one they go to. */
  keys: boolean;
  /** Properties that get their value from RentCast, when only the old budget has a key for it. */
  values: string[];
}
export interface MovePreview extends MoveResult { looseEnds: LooseEnd[]; notes: MoveNotes }
export interface PastMove {
  id: string; movedAt: string; undoneAt: string | null; result: MoveResult;
  /** Which of the two budgets isn't there for this person anymore. */
  gone: ("from" | "to")[];
}
/** What's still to do after a move. What's done by now isn't in it. */
export interface MoveNext extends Pick<MoveResult, "already" | "sameNames">, Pick<MoveNotes, "values"> {
  banks: { name: string; accounts: string[] }[];
  /** Connections in the old budget that nothing uses anymore. */
  unused: string[];
}
/** One move, for its own page. There's nothing next once it's undone, or when a budget is gone. */
export interface MoveDetails extends PastMove { next: MoveNext | null }

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/** The picks in a request, or null when that isn't what they are. */
export function readPicks(value: unknown): Picks | null {
  if (!value || typeof value !== "object") return null;
  const given = value as Record<string, unknown>;
  const picks = {} as Picks;
  for (const kind of [...moveKinds, "transactions"] as const) {
    const ids = given[kind] ?? [];
    if (!Array.isArray(ids) || !ids.every(isId)) return null;
    picks[kind] = [...new Set(ids)].sort((a, b) => a - b);
  }
  return picks;
}

export const pickKey = (kind: MoveKind, id: number) => `${kind}:${id}`;

/** An envelope goes along when at least half of what it's used for does. The last year says more than the ones before it. */
function envelopesUsedWith({ usage }: MoveOptions, picked: Set<string>): string[] {
  const tally = new Map<number, { recent: number; ever: number; recentGoing: number; everGoing: number }>();
  for (const { envelope, account, card, recent, ever } of usage) {
    if (account === null && card === null) continue;
    const going = account !== null ? picked.has(pickKey("accounts", account)) : picked.has(pickKey("cards", card!));
    const sum = tally.get(envelope) ?? { recent: 0, ever: 0, recentGoing: 0, everGoing: 0 };
    sum.recent += recent; sum.ever += ever;
    if (going) { sum.recentGoing += recent; sum.everGoing += ever; }
    tally.set(envelope, sum);
  }
  return [...tally].filter(([, { recent, ever, recentGoing, everGoing }]) => recent ? recentGoing * 2 >= recent : everGoing * 2 >= ever)
    .map(([envelope]) => pickKey("envelopes", envelope));
}

/** A property, its loan and its income go together. */
function tiedToProperty({ loans, income }: MoveOptions, picked: Set<string>): string[] {
  return ([["loans", loans], ["income", income]] as const).flatMap(([kind, items]) => items.flatMap(({ id, asset }) => {
    if (asset === null) return [];
    const [item, property] = [pickKey(kind, id), pickKey("assets", asset)];
    return [picked.has(property) && item, picked.has(item) && property].filter((key): key is string => !!key);
  }));
}

/**
 * Everything that's ticked. `chosen` is what the person ticked or unticked, and it always wins.
 * `suggested` is what goes along with the rest, whether or not they kept it.
 */
export function withSuggestions(options: MoveOptions, chosen: ReadonlyMap<string, boolean>): { picked: Set<string>; suggested: Set<string> } {
  // The list can load again after something in it was deleted.
  const here = new Set(moveKinds.flatMap((kind) => options[kind].map(({ id }) => pickKey(kind, id))));
  let picked = new Set<string>(), suggested = new Set<string>();
  // Ticking more only ever suggests more, so this stops.
  for (;;) {
    suggested = new Set([...envelopesUsedWith(options, picked), ...tiedToProperty(options, picked)].filter((key) => here.has(key)));
    const next = new Set([...chosen].filter(([key, on]) => on && here.has(key)).map(([key]) => key));
    for (const key of suggested) if (chosen.get(key) ?? true) next.add(key);
    if (next.size === picked.size) return { picked, suggested };
    picked = next;
  }
}

export function picksFrom(picked: ReadonlySet<string>, transactions: number[] = []): Picks {
  const picks = readPicks({ transactions })!;
  for (const key of picked) {
    const [kind, id] = key.split(":");
    picks[kind as MoveKind].push(Number(id));
  }
  return readPicks(picks)!;
}

/** "Checking, Savings and 3 more" */
export function namesOf(names: string[], most = 3): string {
  if (names.length <= most) return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${names.slice(0, most - 1).join(", ")} and ${names.length - most + 1} more`;
}

/** What moved, the most telling first. */
export const movedNames = ({ moved }: Pick<MoveResult, "moved">) => moveKinds.flatMap((kind) => moved[kind].map(({ name }) => name));

/** Why an undo was turned down, as the database counts it. */
export type UndoProblem =
  | { problem: "edited"; edited: Record<string, Partial<Record<"changed" | "deleted", { count: number; names: string[] }>>> }
  | { problem: "used"; links: Record<string, number> }
  | { problem: "gone" | "budget" | "busy" | "later" | "failed" };

const things: Record<string, [one: string, more: string]> = {
  transactions: ["transaction that moved", "transactions that moved"],
  goals: ["goal that moved", "goals that moved"],
  pending_checks: ["pending check that moved", "pending checks that moved"],
};

const plainly = {
  budget: "One of the two budgets was deleted, or isn’t yours anymore. If you deleted it, bring it back first.",
  gone: "This move isn’t here anymore.",
  busy: "One of these budgets is being updated right now. Wait a minute, then try again.",
  later: "A newer move is in the way. Undo that one first, then this one.",
  failed: "Something went wrong, and nothing changed. Please try again.",
};

/** Plain reasons, the ones a person can do something about first. */
export function whyNoUndo(problem: UndoProblem, to: string): string[] {
  if (problem.problem !== "edited" && problem.problem !== "used") return [plainly[problem.problem]];
  if (problem.problem === "edited") {
    return Object.entries(problem.edited).flatMap(([table, ways]) => (["changed", "deleted"] as const).flatMap((how) => {
      if (!ways[how]) return [];
      const { count, names } = ways[how], one = count === 1;
      const what = things[table] ? `${count.toLocaleString("en-US")} ${things[table][one ? 0 : 1]}` : names.length < count ? `${names.join(", ")} and ${count - names.length} more` : namesOf(names);
      return [`${what} ${one ? "was" : "were"} ${how} since.`];
    }));
  }
  const has = (start: string) => Object.keys(problem.links).some((link) => link.startsWith(start));
  const reasons = [
    has("plaid_items.") && `A bank is connected in ${to} to an account that moved. Disconnect it there first.`,
    has("queued_imports.") && `Imports in ${to} are waiting for an account that moved. Review or delete them first.`,
    has("transactions.") && "There are new transactions on an account that moved.",
    has("transaction_splits.") && "New transactions use an envelope that moved.",
    has("goals.") && "A goal tracks something that moved.",
    (has("loans.") || has("income_streams.")) && "A loan or income is linked to a property that moved.",
    has("automatic_import_setups.") && `An email import in ${to} brings in an account that moved.`,
  ].filter((reason): reason is string => !!reason);
  return reasons.length ? reasons : ["Something added since uses what moved."];
}
