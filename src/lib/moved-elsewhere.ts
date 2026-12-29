import { NextResponse } from "next/server";
import type { MoveResult } from "./account-moves";
import { getTypesPresentInBackup, resolveBackupTypeSelection, type BackupDataType } from "./backup-data-types";
import type { UserBackupData } from "./backup-utils";
import { backupFacts, checkFor, checkKey, movableTypes, needsAnswer, type BackupFacts, type LeaveOut, type MovableType, type RestoreAnswer, type RestoreCheck } from "./restore-check";
import { chunkValues, fetchAllPages } from "./supabase/fetch-all-pages";
import { createServiceRoleClient } from "./supabase/server";

type Move = { from_budget: number; to_budget: number | null; undone_at: string | null; picks: { transactions?: number[] }; result: MoveResult };

/** What restoring a backup into this budget would bring back twice or lose. Pass a person who may restore it. */
async function lookAround(budgetId: number, userId: string, { budget, records }: BackupFacts): Promise<{ check: RestoreCheck; transactions: number[] }> {
  const db = createServiceRoleClient();
  const { data: here, error } = await db.from("budget_accounts").select("owner_id").eq("id", budgetId).single();
  if (error) throw error;
  // Accounts only ever move between budgets with one owner, so those are the only places to look.
  const { data: budgets, error: budgetsError } = await db.from("budget_accounts").select("id, name, account_users(user_id, status)").eq("owner_id", here.owner_id).is("deleted_at", null);
  if (budgetsError) throw budgetsError;
  const canOpen = (members: { user_id: string; status: string }[]) => userId === here.owner_id || members.some((member) => member.user_id === userId && member.status === "active");
  const names = new Map(budgets.map(({ id, name, account_users }) => [Number(id), canOpen(account_users) ? name as string : null]));

  const other = budget && budget.id !== budgetId ? { name: budget.name, stays: !!names.get(budget.id) } : null;
  const nothing = { check: { elsewhere: [], lost: [], other }, transactions: [] };
  // With another budget's backup, all of it is somewhere else, and none of what's here is in it.
  if (other) return nothing;
  const { data: moves, error: movesError } = await db.from("account_moves").select("from_budget, to_budget, undone_at, picks, result").eq("owner_id", here.owner_id).order("moved_at").returns<Move[]>();
  if (movesError) throw movesError;
  if (!moves.length) return nothing;
  const types = Object.keys(movableTypes) as MovableType[];
  const now = new Map<string, { id: number; name: string; budget: number }>();
  await Promise.all(types.map(async (type) => {
    const label = type === "pending_checks" ? "description" : "name";
    const rows = await fetchAllPages(async (from, to) => {
      const { data, error } = await db.from(type).select(`id, account_id, ${label}`).in("account_id", [...names.keys()]).order("id").range(from, to);
      if (error) throw error;
      return data as unknown as { id: number; account_id: number; name?: string; description?: string }[];
    });
    for (const { id, account_id, name, description } of rows) now.set(`${type}:${id}`, { id, name: name ?? description ?? "", budget: Number(account_id) });
  }));
  // Restoring a budget gives its records new ids, so after that only the name says which one it is.
  const has = (budgetWith: number, type: MovableType, name: string) => [...now].some(([key, record]) => key.startsWith(`${type}:`) && record.budget === budgetWith && record.name === name);
  const movedTo = new Map<string, number>(), cameIn: BackupFacts["records"] = [];
  for (const { to_budget, undone_at, result } of moves) if (to_budget && !undone_at) for (const type of types) for (const { id, name } of result.moved[movableTypes[type]]) {
    movedTo.set(`${type}:${id}`, to_budget);
    if (to_budget === budgetId) cameIn.push({ type, id, name });
  }

  const elsewhere = records.flatMap((record) => {
    const key = `${record.type}:${record.id}`, held = now.get(key), sent = movedTo.get(key);
    const where = held ? held.budget : sent && names.has(sent) && has(sent, record.type, record.name) ? sent : budgetId;
    return where === budgetId ? [] : [{ ...record, budget: names.get(where) ?? null }];
  });
  const inBackup = new Set(records.flatMap(({ type, id, name }) => [`${type}:${id}`, `${type}=${name}`]));
  const lost = cameIn.filter(({ type, id, name }) => {
    const held = now.get(`${type}:${id}`);
    return (held ? held.budget === budgetId : has(budgetId, type, name)) && !inBackup.has(`${type}:${id}`) && !inBackup.has(`${type}=${name}`);
  });
  // Ones with no account can move by themselves, out of here or, after an undo, back to where they were.
  const single = moves.flatMap(({ from_budget, to_budget, picks }) => [from_budget, to_budget].includes(budgetId) ? picks.transactions ?? [] : []);
  const away = await Promise.all(chunkValues([...new Set(single)], 200).map(async (ids) => {
    const { data, error } = await db.from("transactions").select("id").in("id", ids).neq("budget_account_id", budgetId);
    if (error) throw error;
    return data.map(({ id }) => id as number);
  }));
  return { check: { elsewhere, lost: [...new Map(lost.map((record) => [`${record.type}:${record.id}`, record])).values()], other }, transactions: away.flat() };
}

export const checkRestore = async (budgetId: number, userId: string, facts: BackupFacts) => (await lookAround(budgetId, userId, facts)).check;

/** What to leave out of a restore, going by the person's answer. Or the question they still have to answer. */
export async function readyToRestore(budgetId: number, userId: string, backup: UserBackupData, answer: Partial<RestoreAnswer>, selected?: BackupDataType[]): Promise<{ leaveOut?: LeaveOut } | { ask: RestoreCheck }> {
  const { check: all, transactions } = await lookAround(budgetId, userId, backupFacts(backup));
  const check = selected ? checkFor(all, resolveBackupTypeSelection(selected, { limitTo: getTypesPresentInBackup(backup) })) : all;
  if (!needsAnswer(check)) return {};
  if (answer.seen !== checkKey(check) || (check.elsewhere.length && answer.moved !== "leave" && answer.moved !== "bring")) return { ask: check };
  return answer.moved === "leave" ? { leaveOut: { records: check.elsewhere, transactions } } : {};
}

/** Nothing was restored. The page shows what's in "check" and sends the person's answer. */
export const askFirst = (check: RestoreCheck) => NextResponse.json({
  error: "Accounts have moved between your budgets since this backup was made, or it’s from another budget. Check what restoring it would do, then confirm.",
  code: "check", check, seen: checkKey(check),
}, { status: 409 });
