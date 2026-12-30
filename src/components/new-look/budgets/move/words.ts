import { moveKinds, namesOf, type LooseEnd, type LooseReason, type MoveKind, type MoveOptions, type MovePreview, type MoveResult } from "@/lib/account-moves";
import { money } from "@/lib/new-look";

/** The order on the page. Envelopes are last, because the rest decides which ones are suggested. */
export const kindOrder: MoveKind[] = ["accounts", "cards", "assets", "loans", "income", "checks", "envelopes"];
export const kindTitles: Record<MoveKind, string> = {
  accounts: "Bank & cash accounts", cards: "Credit cards", assets: "Investments & assets", loans: "Loans", income: "Income", checks: "Pending checks & deposits", envelopes: "Envelopes",
};
const words: Record<MoveKind, string> = { accounts: "account", cards: "card", assets: "asset", loans: "loan", income: "income source", checks: "pending check", envelopes: "envelope" };
export const count = (many: number, one: string, more = `${one}s`) => `${many.toLocaleString("en-US")} ${many === 1 ? one : more}`;

/** "2 accounts, 1 card and 8 envelopes" */
export const howMany = (counts: Partial<Record<MoveKind, number>>) => namesOf(kindOrder.flatMap((kind) => counts[kind] ? [count(counts[kind], words[kind])] : []), kindOrder.length);

/** "Personal’s" and "Rentals’" */
const whose = (budget: string) => /s$/i.test(budget) ? `${budget}’` : `${budget}’s`;
export const amountOf = (kind: MoveKind, amount: number) => `${money(amount)}${kind === "cards" || kind === "loans" ? " owed" : kind === "income" ? " a year" : ""}`;
/** For a day like 2026-11-03. */
export const onDay = (day: string) => new Date(`${day.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** For when something was done. With the time, because two moves can be on the same day. */
export const moment = (time: string) => new Date(time).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

/** "3 of its 40 transactions are", "All 12 of its transactions are" or "Its only transaction is". */
const share = (some: number, all: number, when = "") => some < all ? `${some.toLocaleString("en-US")} of its ${count(all, "transaction")}${when} ${some === 1 ? "is" : "are"}`
  : all === 1 ? `Its only transaction${when} is` : `All ${all.toLocaleString("en-US")} of its transactions${when} are`;

/** Why something was ticked for them. */
export function whySuggested(options: MoveOptions, picked: ReadonlySet<string>, kind: MoveKind, id: number): string {
  if (kind === "envelopes") {
    const used = options.usage.filter((use) => use.envelope === id && (use.account !== null || use.card !== null));
    const sum = (from: typeof used, when: "recent" | "ever") => from.reduce((total, use) => total + use[when], 0);
    const when = sum(used, "recent") ? "recent" : "ever";
    const going = used.filter(({ account, card }) => picked.has(account !== null ? `accounts:${account}` : `cards:${card}`));
    return `${share(sum(going, when), sum(used, when), when === "recent" ? " in the last year" : "")} on what you picked`;
  }
  const property = kind === "loans" || kind === "income" ? options[kind].find((item) => item.id === id)?.asset : null;
  const with_ = property ? options.assets.filter((item) => item.id === property) : [...options.loans, ...options.income].filter(({ asset }) => asset === id);
  return `Goes with ${namesOf(with_.map(({ name }) => name))}`;
}

/** What ties something that stays to what moves, and what happens if it does stay. */
function looseReason(reason: LooseReason, kind: LooseEnd["kind"], from: string, to: string): string {
  switch (reason.why) {
    case "purchases": return `${share(reason.count, reason.of)} on something that moves. The last was ${onDay(reason.last)}. If this envelope stays, ${reason.count === 1 ? "that one still shows" : "those still show"} its name in ${to}.`;
    case "envelopes": return `${count(reason.count, "transaction")} on it ${reason.count === 1 ? "is" : "are"} in ${namesOf(reason.with)}, which ${reason.with.length === 1 ? "moves" : "move"}. The last was ${onDay(reason.last)}. If this stays, ${reason.count === 1 ? "it still shows" : "they still show"} the envelope’s name in ${from}.`;
    case "split": return `${reason.count === 1 ? "It isn’t on an account, and it’s" : "They aren’t on any account, and they’re"} split between envelopes that move and ones that stay. The last was ${onDay(reason.last)}. Either way, ${reason.count === 1 ? "it keeps" : "they keep"} the envelopes’ names.`;
    case "goal": return `The goal ${reason.with[0]} moves, and it gets its money from this envelope. If this stays, they’re no longer linked.`;
    case "funding": return `The goal ${reason.with[0]} is for this, and it gets its money from ${reason.with[1]}, which moves. If this stays, they’re no longer linked.`;
    case "property": return `${kind === "assets" ? `${namesOf(reason.with)} ${reason.with.length === 1 ? "is" : "are"} linked to it, and ${reason.with.length === 1 ? "moves" : "move"}` : `It’s linked to ${reason.with[0]}, which moves`}. If this stays, they’re no longer linked.`;
  }
}
export const looseName = ({ kind, name, reasons }: LooseEnd) => kind === "transactions" ? count(reasons[0].why === "split" ? reasons[0].count : 0, "split transaction") : name!;
export const looseReasons = ({ kind, reasons }: LooseEnd, from: string, to: string) => reasons.map((reason) => looseReason(reason, kind, from, to));

/** When a budget's envelopes would hold more than its accounts do. */
export function shortWarnings({ from, to }: Pick<MoveResult, "from" | "to">): string[] {
  const short = ({ before, after }: MoveResult["from"]) => after.available < 0 && after.available < before.available;
  return [
    short(from) && `${whose(from.name)} envelopes would hold ${money(-from.after.available)} more than its accounts have. To fix that, move more of its envelopes too, or keep an account in ${from.name}.`,
    short(to) && `${whose(to.name)} envelopes would hold ${money(-to.after.available)} more than its accounts have. To fix that, keep an envelope in ${from.name}, or move the account its money is in.`,
  ].filter((warning): warning is string => !!warning);
}

/** The same after an undo. That's money somebody set aside since the move, from an account that goes back. */
export const shortAfterUndo = ({ name, by }: { name: string; by: number }) =>
  `${whose(name)} envelopes will hold ${money(by)} more than its accounts have, because of money you set aside since the move. To fix that, take ${money(by)} out of its envelopes afterward.`;

/** What happens to the person's own net worth, when only one of the two budgets counts in it. */
export function ownWorth({ from, to, notes: { counts } }: Pick<MovePreview, "from" | "to" | "notes">): string | null {
  const change = from.after.netWorth - from.before.netWorth, total = (counts.from.netWorth ? change : 0) - (counts.to.netWorth ? change : 0);
  return total ? `Your own net worth goes ${total > 0 ? "up" : "down"} by ${money(Math.abs(total))}, because ${counts.to.netWorth ? from.name : to.name} doesn’t count in it. You can change that under Manage budgets.` : null;
}

/** "Look over 1 warning and 3 choices above", since on a phone they're off the screen. */
export const lookOver = (warnings: number, choices: number) => {
  const words = namesOf([warnings && count(warnings, "warning"), choices && count(choices, "choice")].filter((part): part is string => !!part));
  return words && `Look over ${words} above`;
};

/** Things worth knowing before saying yes. The ones that need doing something afterward come first. */
export function goodToKnow({ from, to, banks, already, sameNames, copies, emails, tools, notes }: MovePreview, toolName: (key: string) => string): string[] {
  const { loseSight, gainSight, counts, keys, values } = notes;
  const moved = emails.filter(({ moved }) => moved), left = emails.filter(({ moved }) => !moved);
  return [
    banks.length > 0 && `${banks.map(({ name, accounts }) => `${name} stops updating ${namesOf(accounts)}`).join(", and ")}. Bank connections can’t move, so you’ll connect ${banks.length === 1 ? "it" : "them"} again in ${to.name}.`,
    values.length > 0 && `${namesOf(values)} ${values.length === 1 ? "stops" : "stop"} getting values from RentCast, because only ${from.name} has a key for it. You can add your key in ${to.name} afterward.`,
    already > 0 && `${count(already, "transaction looks", "transactions look")} like ${already === 1 ? "one" : "ones"} ${to.name} already has. You can check for duplicates there afterward.`,
    loseSight.length > 0 && `${namesOf(loseSight)} can open ${from.name} but not ${to.name}, so they won’t see what moves anymore.`,
    gainSight.length > 0 && `${namesOf(gainSight)} can open ${to.name}, so they’ll see what moves.`,
    counts.from.retirement !== counts.to.retirement && `${counts.to.retirement ? to.name : from.name} counts in your retirement forecast and ${counts.to.retirement ? from.name : to.name} doesn’t, so your forecast changes.`,
    sameNames.length > 0 && `${to.name} already has ${sameNames.length === 1 ? "an envelope" : "envelopes"} named ${namesOf(sameNames)}, so it’ll have two${sameNames.length === 1 ? "" : " of each"}. You can rename one afterward.`,
    !!copies.to?.length && `${to.name} gets ${copies.to.length === 1 ? "an archived envelope" : "archived envelopes"} named ${namesOf(copies.to)}, with no money in ${copies.to.length === 1 ? "it" : "them"}, so old transactions keep their names.`,
    !!copies.from?.length && `${from.name} keeps ${copies.from.length === 1 ? "an archived envelope" : "archived envelopes"} named ${namesOf(copies.from)}, with no money in ${copies.from.length === 1 ? "it" : "them"}, so old transactions keep their names.`,
    moved.length > 0 && `Statements emailed for ${namesOf(moved.map(({ name }) => name))} arrive in ${to.name} from now on. The email address stays the same.`,
    left.length > 0 && `The email address for ${namesOf(left.map(({ name }) => name))} also brings in accounts that stay, so its statements keep arriving in ${from.name}.`,
    tools.length > 0 && `${namesOf(tools.map(toolName))} ${tools.length === 1 ? "turns" : "turn"} on in ${to.name}, because what moves uses ${tools.length === 1 ? "it" : "them"}.`,
    keys && `API keys and AI apps connected to ${from.name} but not ${to.name} won’t see what moved.`,
  ].filter((note): note is string => !!note);
}

/** "1,204 transactions, 3 recurring charges and the goal Pay off Oak go with them." */
export function goesAlong({ transactions, recurring, moved }: Pick<MoveResult, "transactions" | "recurring" | "moved">, past = false): string | null {
  const goals = moved.goals.map(({ name }) => name), items = moveKinds.reduce((sum, kind) => sum + moved[kind].length, 0);
  const along = [transactions && count(transactions, "transaction"), recurring && count(recurring, "recurring charge"), goals.length && `the ${goals.length === 1 ? "goal" : "goals"} ${namesOf(goals, 5)}`].filter((part): part is string => !!part);
  const words = `${namesOf(along)} ${past ? "went" : transactions + recurring + goals.length === 1 ? "goes" : "go"} with ${items === 1 ? "it" : "them"}.`;
  return along.length ? words[0].toUpperCase() + words.slice(1) : null;
}
