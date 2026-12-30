import { NextResponse } from "next/server";
import type { MoveResult } from "./account-moves";
import { contentsOf, planRestore, type BackupDataType } from "./backup-data-types";
import type { UserBackupData } from "./backup-utils";
import type { RestoreOptions } from "./restore-backup";
import { backupFacts, checkFor, checkKey, movableTypes, needsAnswer, type BackupFacts, type BackupRecord, type MovableType, type RestoreAnswer, type RestoreCheck } from "./restore-check";
import { chunkValues, fetchAllPages } from "./supabase/fetch-all-pages";
import { createServiceRoleClient } from "./supabase/server";

type Move = { from_budget: number; to_budget: number | null; moved_at: string; undone_at: string | null; picks: { transactions?: number[] }; result: MoveResult };
/** Something in one of the owner's budgets now. */
interface Held extends BackupRecord { budget: number; archived: boolean }
type HeldRow = { id: number; account_id: number; name?: string; description?: string; is_archived?: boolean };

/** The app and the database each have a clock. A backup made just before a move still has to come before it. */
const CLOCKS = 10 * 60_000;
const types = Object.keys(movableTypes) as MovableType[];
const keyOf = ({ type, id }: Pick<BackupRecord, "type" | "id">) => `${type}:${id}`;

/** What restoring a backup into this budget would bring back twice or lose. Pass a person who may restore it. */
async function lookAround(budgetId: number, userId: string, { budget, made, records, addresses }: BackupFacts): Promise<{ check: RestoreCheck; transactions: number[]; sources: number[]; keepFrom?: string }> {
  const db = createServiceRoleClient();
  const { data: here, error } = await db.from("budget_accounts").select("owner_id").eq("id", budgetId).single();
  if (error) throw error;
  // Accounts only ever move between budgets with one owner, so those are the only places to look. A deleted one can still be brought back.
  const [{ data: budgets, error: budgetsError }, { data: moves, error: movesError }] = await Promise.all([
    db.from("budget_accounts").select("id, name, deleted_at, account_users(user_id, status)").eq("owner_id", here.owner_id),
    db.from("account_moves").select("from_budget, to_budget, moved_at, undone_at, picks, result").eq("owner_id", here.owner_id).order("moved_at").returns<Move[]>(),
  ]);
  if (budgetsError || movesError) throw budgetsError ?? movesError;
  const isOwner = userId === here.owner_id;
  /** The names of the ones this person can open. */
  const names = new Map(budgets.filter(({ deleted_at, account_users }) => isOwner || (!deleted_at && account_users.some((member) => member.user_id === userId && member.status === "active")))
    .map(({ id, name, deleted_at }) => [Number(id), deleted_at ? `${name} (deleted)` : name as string]));
  const deleted = new Set(budgets.flatMap(({ id, deleted_at }) => deleted_at ? [Number(id)] : []));
  const source = budget?.id ?? budgetId;
  const other = budget && source !== budgetId ? { name: budget.name, stays: names.has(source) && !deleted.has(source) } : null;

  const now = new Map<string, Held>();
  await Promise.all(types.map(async (type) => {
    const label = type === "pending_checks" ? "description" : type === "categories" ? "name, is_archived" : "name";
    const rows = await fetchAllPages(async (from, to) => {
      const { data, error } = await db.from(type).select(`id, account_id, ${label}`).in("account_id", budgets.map(({ id }) => id)).order("id").range(from, to);
      if (error) throw error;
      return data as unknown as HeldRow[];
    });
    for (const { id, account_id, name, description, is_archived } of rows) now.set(`${type}:${id}`, { type, id, name: name ?? description ?? "", budget: Number(account_id), archived: !!is_archived });
  }));
  // A restore can give things new ids, and after that only the name says which is which. An archived envelope may just be what a move left behind for old purchases.
  const has = (where: number, { type, name }: Pick<BackupRecord, "type" | "name">) => [...now.values()].some((held) => held.budget === where && held.type === type && held.name === name && !held.archived);
  const moved = moves.flatMap(({ from_budget: from, to_budget: to, moved_at: at, undone_at, result }) => undone_at ? []
    : types.flatMap((type) => result.moved[movableTypes[type]].map(({ id, name }) => ({ type, id, name, from, to, at }))));
  const placeOf = (record: typeof moved[number]) => now.get(keyOf(record))?.budget ?? (record.to && has(record.to, record) ? record.to : null);

  const since = moved.filter(({ from, at }) => from === source && (!made || Date.parse(at) > Date.parse(made) - CLOCKS));
  const away = records.flatMap((record) => {
    const held = now.get(keyOf(record)), same = since.filter(({ type }) => type === record.type);
    const took = same.find(({ id }) => id === record.id) ?? (held || has(budgetId, record) ? undefined : same.find(({ name }) => name === record.name));
    const where = held?.budget ?? (took && placeOf(took));
    // Somebody who can't open the other budget only hears about what left this one.
    return !where || where === budgetId || where === source || !(names.has(where) || (took && source === budgetId)) ? [] : [{ record, where, took }];
  });

  const saved = new Set(records.map(keyOf));
  const lost = moved.filter((record) => record.to === budgetId && placeOf(record) === budgetId && !saved.has(keyOf(record))
    && !records.some((one) => one.type === record.type && one.name === record.name && !now.has(keyOf(one)))).map(({ type, id, name }) => ({ type, id, name }));

  // Ones with no account can move by themselves, out of the backup's budget or, after an undo, back to where they were.
  const single = moves.flatMap(({ from_budget, to_budget, picks }) => [from_budget, to_budget].includes(source) ? picks.transactions ?? [] : []);
  const gone = await Promise.all(chunkValues([...new Set(single)], 200).map(async (ids) => {
    const { data, error } = await db.from("transactions").select("id").in("id", ids).neq("budget_account_id", budgetId).neq("budget_account_id", source);
    if (error) throw error;
    return data.map(({ id }) => id as number);
  }));
  const others = budgets.map(({ id }) => Number(id)).filter((id) => id !== budgetId && id !== source);
  const [{ data: setups, error: setupsError }, { data: banks, error: banksError }] = await Promise.all([
    db.from("automatic_import_setups").select("id, account_id").in("account_id", [budgetId, ...others]),
    db.from("plaid_items").select("lifecycle").eq("account_id", budgetId),
  ]);
  if (setupsError || banksError) throw setupsError ?? banksError;
  // One that's in another budget moved there, and what happens to that is up to the answer.
  const known = new Set(setups.map(({ id }) => id as number));
  const left = away.flatMap(({ took }) => took ? [Date.parse(took.at)] : []);
  return {
    check: {
      elsewhere: away.map(({ record, where }) => ({ ...record, budget: names.get(where) ?? null, ...(deleted.has(where) && { deleted: true }) })),
      // With another budget's backup, nothing that's here is in it, and the person is told that instead.
      lost: other ? [] : [...new Map(lost.map((record) => [keyOf(record), record])).values()],
      other,
      banks: banks.some(({ lifecycle }) => !["disconnecting", "disconnected"].includes(lifecycle)) || undefined,
      newAddress: addresses.some((id) => !known.has(id)) || undefined,
    },
    transactions: gone.flat(),
    sources: setups.filter(({ account_id }) => Number(account_id) !== budgetId).map(({ id }) => id as number),
    // From the day the first of them left, this budget's own net worth history is the right one.
    keepFrom: !other && left.length ? new Date(Math.min(...left)).toISOString().slice(0, 10) : undefined,
  };
}

export const checkRestore = async (budgetId: number, userId: string, facts: BackupFacts) => (await lookAround(budgetId, userId, facts)).check;

/** What to restore and what to leave out, going by the person's answer. Or the question they still have to answer. */
export async function readyToRestore(budgetId: number, userId: string, backup: UserBackupData, answer: Partial<RestoreAnswer>, selected?: BackupDataType[]): Promise<RestoreOptions | { ask: RestoreCheck }> {
  const { check: all, transactions, sources, keepFrom } = await lookAround(budgetId, userId, backupFacts(backup));
  const plan = planRestore(contentsOf(backup), selected), check = checkFor(all, plan), moved = check.elsewhere.length > 0;
  if (needsAnswer(check) && (answer.seen !== checkKey(check) || (moved && answer.moved !== "leave" && answer.moved !== "bring"))) return { ask: check };
  // What moved and isn't picked stays where it is without asking, and so do its transactions.
  const bring = moved && answer.moved === "bring", records = bring ? all.elsewhere.filter(({ type }) => !plan.types.includes(type)) : all.elsewhere;
  if (!records.length && (bring || !transactions.length)) return { plan };
  return { plan, leaveOut: { records, transactions: bring ? [] : transactions, sources: bring ? [] : sources }, keepFrom: bring ? undefined : keepFrom };
}

/** Nothing was restored. The page shows what's in "check" and sends the person's answer. */
export const askFirst = (check: RestoreCheck) => NextResponse.json({
  error: "Accounts have moved between your budgets since this backup was made, or it’s from another budget. Check what restoring it would do, then confirm.",
  code: "check", check, seen: checkKey(check),
}, { status: 409 });
