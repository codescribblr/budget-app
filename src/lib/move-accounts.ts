import { NextResponse } from "next/server";
import { movedNames, namesOf, readPicks, type MoveNext, type MoveNotes, type MoveOptions, type MovePreview, type MoveResult, type PastMove, type Picks, type UndoProblem } from "./account-moves";
import { deleteBackup, saveBackup } from "./backup-storage";
import { exportAccountDataForAccount } from "./backup-utils";
import { movableTypes } from "./restore-check";
import { getAuthenticatedUser } from "./supabase-queries";
import { createServiceRoleClient } from "./supabase/server";
import { budgetsWithCounting } from "./what-counts";

/** The commands are in migration 198. Each one checks that this person owns both budgets. */

const problems = {
  nothing: ["Pick something to move first.", 400],
  gone: ["Something you picked isn’t in this budget anymore. Check the list, then try again.", 409],
  waiting: ["These accounts have imports waiting for review. Finish or delete them first, so none get left behind.", 409],
  budget: ["You can only move accounts between two budgets you own.", 403],
  busy: ["One of these budgets is being updated right now. Wait a minute, then try again.", 409],
  changed: ["Something changed since you checked, so nothing moved.", 409],
  unsafe: ["We stopped this move, because it could have left something behind. Nothing changed.", 409],
  another: ["This page already moved something else, so nothing more moved. Reload it, then check again.", 409],
  backup: ["We couldn’t back up both budgets first, so nothing moved. Please try again.", 500],
  failed: ["Something went wrong, and nothing moved. Please try again.", 500],
} as const;
export type MoveProblem = { problem: keyof typeof problems; waiting?: { name: string; count: number }[]; why?: string };

export function moveProblem({ problem, waiting, why }: MoveProblem) {
  if (why) console.error("A move between budgets was stopped:", why);
  const [error, status] = problems[problem];
  return NextResponse.json({ error, code: problem, waiting }, { status });
}

/** The person moving these, straight from the sign-in check. */
type Person = { id: string };
export interface MoveRequest { from: number; to: number; picks: Picks }
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readMove(body: unknown): MoveRequest | null {
  const { from, to, picks: given } = (body ?? {}) as Record<string, unknown>, picks = readPicks(given);
  return picks && Number.isSafeInteger(from) && Number.isSafeInteger(to) ? { from: from as number, to: to as number, picks } : null;
}

export async function movesRoute(what: string, answer: (person: Person) => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await answer((await getAuthenticatedUser()).user);
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error(`Couldn’t ${what}:`, error);
    return NextResponse.json({ error: `We couldn’t ${what}. Please try again.` }, { status: 500 });
  }
}

async function command<T>(name: string, given: Record<string, unknown>): Promise<T> {
  const { data, error } = await createServiceRoleClient().rpc(name, given);
  if (error) throw error;
  return data;
}

export const moveOptions = (person: Person, from: number) =>
  command<MoveOptions | MoveProblem>("account_move_options", { p_owner: person.id, p_from: from });

export async function previewMove(person: Person, { from, to, picks }: MoveRequest): Promise<MovePreview | MoveProblem> {
  const result = await command<Omit<MovePreview, "notes"> | MoveProblem>("preview_account_move", { p_owner: person.id, p_from: from, p_to: to, p_picks: picks });
  return "problem" in result ? result : { ...result, notes: await notesFor(person.id, from, to, picks.assets) };
}

/** Only for budgets that preview_account_move has just agreed belong to this person. */
async function notesFor(owner: string, from: number, to: number, assets: number[]): Promise<MoveNotes> {
  const db = createServiceRoleClient();
  const [members, keys, counting, values] = await Promise.all([
    db.from("account_users").select("account_id, user_id").in("account_id", [from, to]).eq("status", "active"),
    db.from("api_keys").select("budget_account_id, expires_at, extra:agent_extra_budgets(budget_account_id)").eq("created_by", owner).is("revoked_at", null),
    budgetsWithCounting(),
    withoutValues(from, to, assets),
  ]);
  const error = members.error || keys.error;
  if (error) throw error;
  const inBudget = (budget: number) => new Set(members.data!.filter(({ account_id }) => account_id === budget).map(({ user_id }) => user_id as string));
  const [fromPeople, toPeople] = [inBudget(from), inBudget(to)];
  const emails = (ids: string[]) => Promise.all(ids.map(async (id) => (await db.auth.admin.getUserById(id)).data.user?.email ?? "Someone you share with"));
  const [loseSight, gainSight] = await Promise.all([
    emails([...fromPeople].filter((id) => !toPeople.has(id))),
    emails([...toPeople].filter((id) => !fromPeople.has(id))),
  ]);
  const counts = (budget: number) => {
    const { netWorth = true, retirement = true } = counting.find(({ accountId }) => accountId === budget) ?? {};
    return { netWorth, retirement };
  };
  // An AI app that can use both still sees what moved.
  const blind = keys.data!.some(({ budget_account_id, expires_at, extra }) => {
    const covers = (budget: number) => [budget_account_id, ...extra.map((row) => row.budget_account_id)].includes(budget);
    return covers(from) && !covers(to) && (!expires_at || new Date(expires_at) > new Date());
  });
  return { loseSight, gainSight, counts: { from: counts(from), to: counts(to) }, keys: blind, values };
}

/** Which of these properties get their value from RentCast, when that stops because only the old budget has a key for it. */
async function withoutValues(from: number, to: number, assets: number[]): Promise<string[]> {
  if (!assets.length) return [];
  const db = createServiceRoleClient();
  const [keys, found] = await Promise.all([
    db.from("integration_settings").select("account_id").in("account_id", [from, to]).eq("integration_type", "rentcast").eq("is_enabled", true).not("encrypted_api_key", "is", null),
    db.from("non_cash_assets").select("name").in("id", assets).in("account_id", [from, to]).eq("rentcast_enabled", true).order("id"),
  ]);
  const error = keys.error || found.error;
  if (error) throw error;
  const has = (budget: number) => keys.data!.some(({ account_id }) => Number(account_id) === budget);
  return has(from) && !has(to) ? found.data!.map(({ name }) => name as string) : [];
}

/** The move this id was used for. The same id with other picks is a mistake, and mustn't say those moved. */
async function alreadyMade(person: Person, id: string, asked: MoveRequest): Promise<PastMove | MoveProblem | null> {
  const { data, error } = await createServiceRoleClient().from("account_moves").select("from_budget, to_budget, picks").eq("owner_id", person.id).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const same = Number(data.from_budget) === asked.from && Number(data.to_budget) === asked.to && JSON.stringify(readPicks(data.picks)) === JSON.stringify(asked.picks);
  return same ? pastMove(person, id) : { problem: "another" };
}

/**
 * Moves them, or says why not. `id` comes from the person's page, so asking twice moves once, and
 * `check` is what they were shown, so anything that changed since stops it.
 * Throws when nobody can tell whether they moved. Asking again with the same id says so.
 */
export async function moveAccounts(person: Person, id: string, asked: MoveRequest, check: string): Promise<PastMove | MoveProblem> {
  const before = await alreadyMade(person, id, asked);
  if (before) return before;
  const { from, to, picks } = asked;
  const db = createServiceRoleClient();
  // The backups read whole budgets, so this can't wait for the move to check who owns them.
  const { count, error } = await db.from("budget_accounts").select("id", { count: "exact", head: true }).in("id", [from, to]).eq("owner_id", person.id).is("deleted_at", null);
  if (error) throw error;
  if (from === to || count !== 2) return { problem: "budget" };

  const budgets = [from, to];
  const backups = await Promise.allSettled(budgets.map(async (budget) => (await saveBackup(db, budget, person.id, await exportAccountDataForAccount(budget, person.id))).id));
  const discard = () => Promise.all(backups.map((backup, n) => backup.status === "fulfilled" && deleteBackup(db, budgets[n], backup.value)))
    .catch((failed) => console.error("Error deleting the backups of a move that didn’t happen:", failed));
  const [fromBackup, toBackup] = backups.map((backup) => backup.status === "fulfilled" ? backup.value : null);
  if (!fromBackup || !toBackup) {
    await discard();
    console.error("Couldn’t back up a budget before a move:", ...backups.flatMap((backup) => backup.status === "rejected" ? [backup.reason] : []));
    return { problem: "backup" };
  }
  try {
    const result = await command<(MoveResult & { again?: true }) | MoveProblem>("move_accounts", {
      p_owner: person.id, p_id: id, p_from: from, p_to: to, p_picks: picks, p_check: check, p_from_backup: fromBackup, p_to_backup: toBackup,
    });
    if ("problem" in result || result.again) await discard();
    if ("problem" in result) return result;
  } catch (failed) {
    // An error with a code is the database saying no, so nothing moved. Without one the answer got lost, and the move
    // may be there or still on its way. Then the backups have to stay.
    if (!(failed as { code?: string }).code) return await pastMove(person, id) ?? Promise.reject(failed);
    await discard();
    console.error("A move between budgets failed:", failed);
    return { problem: "failed" };
  }
  return (await pastMove(person, id))!;
}

type BudgetNow = { name: string; owner_id: string; deleted_at: string | null } | null;
interface MoveRow { id: string; moved_at: string; undone_at: string | null; result: MoveResult; from: BudgetNow; to: BudgetNow }
const columns = "id, moved_at, undone_at, result, from:budget_accounts!account_moves_from_budget_fkey(name, owner_id, deleted_at), to:budget_accounts!account_moves_to_budget_fkey(name, owner_id, deleted_at)";
/** With what the two budgets are called now. */
const renamed = ({ result, from, to }: Pick<MoveRow, "result" | "from" | "to">): MoveResult =>
  ({ ...result, from: { ...result.from, name: from?.name ?? result.from.name }, to: { ...result.to, name: to?.name ?? result.to.name } });
const asPastMove = (person: Person, row: MoveRow): PastMove => ({
  id: row.id, movedAt: row.moved_at, undoneAt: row.undone_at, result: renamed(row),
  gone: (["from", "to"] as const).filter((side) => row[side]?.owner_id !== person.id || row[side].deleted_at),
});

/** Newest first. */
export async function pastMoves(person: Person): Promise<PastMove[]> {
  const { data, error } = await createServiceRoleClient().from("account_moves").select(columns).eq("owner_id", person.id).order("moved_at", { ascending: false }).limit(50).overrideTypes<MoveRow[], { merge: false }>();
  if (error) throw error;
  return data.map((row) => asPastMove(person, row));
}

export async function pastMove(person: Person, id: string): Promise<PastMove | null> {
  const { data, error } = await createServiceRoleClient().from("account_moves").select(columns).eq("owner_id", person.id).eq("id", id).maybeSingle().overrideTypes<MoveRow, { merge: false }>();
  if (error) throw error;
  return data && asPastMove(person, data);
}

const sameName = (name: string) => name.trim().toLowerCase();

/** What's still to do after a move, or null when it's undone or one of the budgets is gone. */
export async function whatsNext({ undoneAt, gone, result: { from, to, banks, already, sameNames, moved } }: PastMove): Promise<MoveNext | null> {
  if (undoneAt || gone.length) return null;
  const db = createServiceRoleClient();
  const ids = (kind: "accounts" | "cards") => moved[kind].map(({ id }) => id);
  const [connections, accounts, cards, envelopes, values] = await Promise.all([
    db.from("plaid_items").select("account_id, institution, mappings").in("account_id", [from.id, to.id]).neq("lifecycle", "disconnected"),
    db.from("accounts").select("id, name").eq("account_id", to.id).in("id", ids("accounts")),
    db.from("credit_cards").select("id, name").eq("account_id", to.id).in("id", ids("cards")),
    db.from("categories").select("name").eq("account_id", to.id).eq("is_archived", false),
    withoutValues(from.id, to.id, moved.assets.map(({ id }) => id)),
  ]);
  const error = connections.error || accounts.error || cards.error || envelopes.error;
  if (error) throw error;
  const used = (budget: number) => connections.data!.filter(({ account_id }) => Number(account_id) === budget)
    .map(({ institution, mappings }) => ({ institution: institution as string, targets: (mappings as { target: number | null; kind: string }[]).filter(({ target }) => target).map(({ target, kind }) => `${kind === "credit_card" ? "cards" : "accounts"}:${target}`) }));
  const connected = new Set(used(to.id).flatMap(({ targets }) => targets));
  const waiting = [["accounts", accounts.data!], ["cards", cards.data!]] as const;
  const names = envelopes.data!.map(({ name }) => sameName(name));
  return {
    already, values,
    banks: banks.map(({ name, accounts: left }) => ({
      name,
      // They're listed by the name they had, and shown by the one they have.
      accounts: waiting.flatMap(([kind, now]) => moved[kind].filter((item) => left.includes(item.name) && !connected.has(`${kind}:${item.id}`)).flatMap(({ id }) => now.find((item) => item.id === id)?.name ?? [])),
    })).filter(({ accounts }) => accounts.length),
    unused: [...new Set(used(from.id).filter(({ institution, targets }) => !targets.length && banks.some(({ name }) => name === institution)).map(({ institution }) => institution))],
    sameNames: sameNames.filter((name) => names.filter((other) => other === sameName(name)).length > 1),
  };
}

type Available = Record<"from" | "to", { before: number; after: number }>;

/** Puts a move back, or with `onlyAsk`, says whether it could be and what each budget would have available. Throws when nobody can tell. */
export async function undoMove(person: Person, id: string, onlyAsk: boolean): Promise<UndoProblem | { undone: true; available?: Available }> {
  type Answer = { undone: true; available?: Available } | (UndoProblem & { why?: string });
  const result = await command<Answer>("undo_account_move", { p_owner: person.id, p_id: id, p_try: onlyAsk }).catch((failed): Answer => {
    // As with a move, an error with a code is the database saying no.
    if (!(failed as { code?: string }).code) throw failed;
    console.error("Undoing a move between budgets failed:", failed);
    return { problem: "failed" };
  });
  if ("problem" in result && result.why) console.info("A move between budgets can’t be undone:", result.why);
  return result;
}

/** Budgets whose envelopes would hold more than their accounts do, because of money that was set aside since the move. Not when that was so before the move, too. */
export const shortAfterUndo = ({ result }: PastMove, available?: Available) => !available ? [] : (["from", "to"] as const).flatMap((side) => {
  const { before, after } = available[side];
  return after < Math.min(0, before, result[side].before.available) ? [{ name: result[side].name, by: -after }] : [];
});

/** What moved that the old budget has again, such as from a restored backup, so an undo would give it two. Only once undoMove agreed. */
export async function backAlready({ result: { from, moved } }: PastMove): Promise<string[]> {
  const db = createServiceRoleClient();
  const again = await Promise.all((["accounts", "credit_cards", "loans", "non_cash_assets", "categories"] as const).map(async (table) => {
    const names = new Set(moved[movableTypes[table]].map(({ name }) => name));
    if (!names.size) return [];
    const all = db.from(table).select("name").eq("account_id", from.id);
    // An archived envelope is the one the move left there for old purchases.
    const { data, error } = await (table === "categories" ? all.eq("is_archived", false) : all);
    if (error) throw error;
    return data.map(({ name }) => name as string).filter((name) => names.has(name));
  }));
  return [...new Set(again.flat())];
}

/** This budget's backups that were made just before a move, and which one. Only for someone who may see its backups. */
export async function moveBackups(budgetId: number): Promise<Map<number, string>> {
  const { data, error } = await createServiceRoleClient().from("account_moves").select(`from_budget, from_backup, to_backup, ${columns}`).or(`from_budget.eq.${budgetId},to_budget.eq.${budgetId}`)
    .overrideTypes<(MoveRow & { from_budget: number; from_backup: number | null; to_backup: number | null })[], { merge: false }>();
  if (error) throw error;
  return new Map(data.flatMap(({ from_budget, from_backup, to_backup, ...row }) => {
    const out = Number(from_budget) === budgetId, backup = out ? from_backup : to_backup;
    if (!backup) return [];
    const result = renamed(row), names = namesOf(movedNames(result), 2);
    return [[backup, out ? `Made before ${names} moved to ${result.to.name}` : `Made before ${names} moved in from ${result.from.name}`]] as const;
  }));
}
