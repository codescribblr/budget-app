import { NextResponse } from "next/server";
import { movedNames, namesOf, readPicks, type MoveNotes, type MoveOptions, type MovePreview, type MoveResult, type PastMove, type Picks, type UndoProblem } from "./account-moves";
import { deleteBackup, saveBackup } from "./backup-storage";
import { exportAccountDataForAccount } from "./backup-utils";
import { movableTypes } from "./restore-check";
import { getAuthenticatedUser } from "./supabase-queries";
import { createServiceRoleClient } from "./supabase/server";
import { budgetsWithCounting } from "./what-counts";

/** The commands are in migration 196. Each one checks that this person owns both budgets. */

const problems = {
  nothing: ["Pick something to move first.", 400],
  gone: ["Something you picked isn’t in this budget anymore. Check the list, then try again.", 409],
  waiting: ["These accounts have imports waiting for review. Finish or delete them first, so none get left behind.", 409],
  budget: ["You can only move accounts between two budgets you own.", 403],
  busy: ["One of these budgets is being updated right now. Wait a minute, then try again.", 409],
  changed: ["Something changed since you checked, so nothing moved. Here are the new numbers.", 409],
  unsafe: ["We stopped this move, because it could have left something behind. Nothing changed.", 409],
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
  return "problem" in result ? result : { ...result, notes: await notesFor(from, to) };
}

/** Only for budgets that preview_account_move has just agreed belong to this person. */
async function notesFor(from: number, to: number): Promise<MoveNotes> {
  const db = createServiceRoleClient();
  const [members, keys, counting] = await Promise.all([
    db.from("account_users").select("account_id, user_id").in("account_id", [from, to]).eq("status", "active"),
    db.from("api_keys").select("expires_at").eq("budget_account_id", from).is("revoked_at", null),
    budgetsWithCounting(),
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
  const live = keys.data!.some(({ expires_at }) => !expires_at || new Date(expires_at) > new Date());
  return { loseSight, gainSight, counts: { from: counts(from), to: counts(to) }, keys: live };
}

/**
 * Moves them, or says why not. `id` comes from the person's page, so asking twice moves once, and
 * `check` is what they were shown, so anything that changed since stops it.
 */
export async function moveAccounts(person: Person, id: string, { from, to, picks }: MoveRequest, check: string): Promise<PastMove | MoveProblem> {
  const before = await pastMove(person, id);
  if (before) return before;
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
    throw backups.flatMap((backup) => backup.status === "rejected" ? [backup.reason] : [])[0];
  }
  try {
    const result = await command<(MoveResult & { again?: true }) | MoveProblem>("move_accounts", {
      p_owner: person.id, p_id: id, p_from: from, p_to: to, p_picks: picks, p_check: check, p_from_backup: fromBackup, p_to_backup: toBackup,
    });
    if ("problem" in result || result.again) await discard();
    if ("problem" in result) return result;
  } catch (failed) {
    // The answer can get lost after the move went through. What's saved says which it was.
    const moved = await pastMove(person, id);
    if (!moved) await discard();
    if (!moved) throw failed;
  }
  return (await pastMove(person, id))!;
}

const columns = "id, moved_at, undone_at, result";
const asPastMove = ({ id, moved_at, undone_at, result }: { id: string; moved_at: string; undone_at: string | null; result: MoveResult }): PastMove =>
  ({ id, movedAt: moved_at, undoneAt: undone_at, result });

/** Newest first. */
export async function pastMoves(person: Person): Promise<PastMove[]> {
  const { data, error } = await createServiceRoleClient().from("account_moves").select(columns).eq("owner_id", person.id).order("moved_at", { ascending: false }).limit(50);
  if (error) throw error;
  return data.map(asPastMove);
}

export async function pastMove(person: Person, id: string): Promise<PastMove | null> {
  const { data, error } = await createServiceRoleClient().from("account_moves").select(columns).eq("owner_id", person.id).eq("id", id).maybeSingle();
  if (error) throw error;
  return data && asPastMove(data);
}

/** Puts a move back, or with `onlyAsk`, says whether it could be. Null means it was, or could be. */
export async function undoMove(person: Person, id: string, onlyAsk: boolean): Promise<UndoProblem | null> {
  const result = await command<{ undone: true } | (UndoProblem & { why?: string })>("undo_account_move", { p_owner: person.id, p_id: id, p_try: onlyAsk });
  if ("undone" in result) return null;
  if (result.why) console.info("A move between budgets can’t be undone:", result.why);
  return result;
}

/** What moved that the old budget has again, such as from a restored backup, so an undo would give it two. Only once undoMove agreed. */
export async function backAlready({ result: { from, moved } }: PastMove): Promise<string[]> {
  const db = createServiceRoleClient();
  const again = await Promise.all((["accounts", "credit_cards", "loans", "non_cash_assets"] as const).map(async (table) => {
    const names = new Set(moved[movableTypes[table]].map(({ name }) => name));
    if (!names.size) return [];
    const { data, error } = await db.from(table).select("name").eq("account_id", from.id);
    if (error) throw error;
    return data.map(({ name }) => name as string).filter((name) => names.has(name));
  }));
  return [...new Set(again.flat())];
}

/** This budget's backups that were made just before a move, and which one. Only for someone who may see its backups. */
export async function moveBackups(budgetId: number): Promise<Map<number, string>> {
  const { data, error } = await createServiceRoleClient().from("account_moves").select("from_budget, from_backup, to_backup, result").or(`from_budget.eq.${budgetId},to_budget.eq.${budgetId}`);
  if (error) throw error;
  return new Map((data as { from_budget: number; from_backup: number | null; to_backup: number | null; result: MoveResult }[]).flatMap(({ from_budget, from_backup, to_backup, result }) => {
    const out = Number(from_budget) === budgetId, backup = out ? from_backup : to_backup;
    if (!backup) return [];
    const names = namesOf(movedNames(result), 2);
    return [[backup, out ? `Made before ${names} moved to ${result.to.name}` : `Made before ${names} moved in from ${result.from.name}`]] as const;
  }));
}
