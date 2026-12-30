import { archivedImportFileName, restoreImportSource } from "./automatic-imports/archive";
import { namesOf } from "./account-moves";
import { BACKUP_DATA_TYPE_INFO, contentsOf, isBackupDataType, planRestore, typesToFind, validateImportSelection, type BackupDataType, type RestorePlan } from "./backup-data-types";
import type { AccountBackupData, UserBackupData } from "./backup-utils";
import { openBackup, restorePlaid } from "./plaid/backup";
import { withoutMoved, type LeaveOut } from "./restore-check";
import { PREMIUM_FEATURES } from "./subscription-access-control";
import { chunkValues } from "./supabase/fetch-all-pages";
import { createServiceRoleClient } from "./supabase/server";

type Backup = UserBackupData & Partial<AccountBackupData>;
type Row = Record<string, unknown>;

/** Its message is for the person. */
export class RestoreError extends Error {
  constructor(message: string, readonly status = 500) { super(message); }
}

export interface RestoreOptions {
  /** Without one, everything in the backup goes back. */
  plan?: RestorePlan;
  /** What another budget has now, so it isn't brought back here too. */
  leaveOut?: LeaveOut;
  /** The budget keeps its own net worth history from this day on. */
  keepFrom?: string;
}

/** How many of each type couldn't go back to how they were, because something they need isn't here anymore. */
export type LeftOut = Partial<Record<BackupDataType, number>>;

/** What somebody picked to restore, going by their request. Nothing when they didn't say, and then it's everything. */
export function pickedTypes(value: unknown, saved: UserBackupData): BackupDataType[] | undefined {
  // The app doesn't make files like this anymore. A purchase would get its old total, and keep the envelopes it has now.
  const picks = (type: BackupDataType) => Array.isArray(value) ? value.includes(type) : value === undefined || value === null;
  if (saved.transactions?.length && picks("transactions") && !(saved.included_types?.includes("transaction_splits") ?? true)) {
    throw new RestoreError("This file has transactions without the envelopes they were in, so those can’t be restored. Untick “Transactions”, then try again.", 400);
  }
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || !value.length) throw new RestoreError("Pick at least one type of data to restore.", 400);
  const unknown = value.filter((type) => typeof type !== "string" || !isBackupDataType(type));
  if (unknown.length) throw new RestoreError(`Backups don’t have these types of data: ${unknown.join(", ")}.`, 400);
  const { missingDependencies: missing } = validateImportSelection(saved, value);
  if (missing.length) throw new RestoreError(`This backup is missing data that goes with what you picked: ${namesOf(missing.map((type) => BACKUP_DATA_TYPE_INFO[type].label))}.`, 400);
  return value;
}

/** Bank connections come back last, by themselves. The other two are part of the settings. */
const notRecords: BackupDataType[] = ["plaid_connections", "income_settings", "pre_tax_deductions"];

/**
 * Puts a backup's records back in a budget: everything in the plan, or nothing when something goes wrong. It answers with what couldn't go back.
 * The restore is in migration 202, which also checks that this person can edit the budget.
 */
export async function restoreBackup(budgetId: number, personId: string, saved: UserBackupData, { plan, leaveOut, keepFrom }: RestoreOptions = {}): Promise<LeftOut> {
  const db = createServiceRoleClient();
  const whole: Backup = saved, backup = leaveOut ? withoutMoved(whole, leaveOut) : whole;
  const contents = contentsOf(whole), { mode, types: kinds } = plan ?? planRestore(contents);

  // A bank connection only works in the budget it was made in. When it can't be opened, that has to come out before anything changes.
  let banks: ReturnType<typeof openBackup> = null;
  const connections = kinds.includes("plaid_connections") ? whole.plaid_connections?.length ?? 0 : 0, ours = !whole.account || whole.account.id === budgetId;
  if (connections && ours) {
    const { data, error } = await db.from("budget_accounts").select("owner_id").eq("id", budgetId).single();
    if (error) throw notRestored(error);
    try {
      banks = openBackup(budgetId, data.owner_id, whole.plaid_connections!);
    } catch (error) {
      console.error("Couldn’t open a backup’s bank connections:", (error as Error).message);
      throw new RestoreError("We couldn’t open the bank connections in this backup, so nothing was restored. Untick “Plaid connections”, then try again.", 400);
    }
  }

  const id = crypto.randomUUID();
  const parts = [...kinds, ...typesToFind({ mode, types: kinds }, contents.present)].filter((kind) => !notRecords.includes(kind)).flatMap((kind) =>
    inParts(recordsOf(backup, kind)).map((rows, part) => ({ restore_id: id, budget_account_id: budgetId, kind, part, rows })));
  let now: { accounts: Record<string, number>; cards: Record<string, number>; left?: LeftOut } | { problem: "busy" } | undefined, started = false;
  try {
    for (const some of chunkValues(parts, 4)) for (const { error } of await Promise.all(some.map((part) => db.from("restore_parts").insert(part)))) if (error) throw error;
    started = true;
    const { data, error } = await db.rpc("restore_backup", {
      p_restore: id, p_budget: budgetId, p_person: personId, p_kinds: kinds, p_mode: mode, p_rows: parts.reduce((sum, { rows }) => sum + rows.length, 0),
      p_file: { id: whole.account?.id, created_at: whole.account?.created_at, created_by: whole.created_by }, p_paid: PREMIUM_FEATURES, p_keep_from: keepFrom ?? null,
    });
    if (error) throw error;
    now = data as NonNullable<typeof now>;
  } catch (error) {
    throw notRestored(error as { code?: string; message?: string }, started);
  } finally {
    // The restore empties these itself when it works.
    if (!now || "problem" in now) await db.from("restore_parts").delete().eq("restore_id", id);
  }
  if ("problem" in now) throw busy();

  const left = { ...now.left, ...(connections && !ours && { plaid_connections: connections }) };
  if (!banks) return left;
  const ids = (saved: Record<string, number>) => new Map(Object.entries(saved).map(([was, is]) => [Number(was), is]));
  try {
    await restorePlaid(budgetId, banks, ids(now.accounts), ids(now.cards));
  } catch (error) {
    console.error("Couldn’t restore a backup’s bank connections:", (error as Error).message);
    throw new RestoreError("Your backup is back, except for its bank connections. They start over, so transactions you already have may come in again for review. Restore it again to fix that.");
  }
  return left;
}

const busy = () => new RestoreError("This budget is being updated right now, so nothing was restored. Wait a minute, then try again.", 409);

/** Without the details, which can have somebody's records in them. */
function notRestored({ code, message }: { code?: string; message?: string }, started = false): RestoreError {
  console.error("Couldn’t restore a backup:", code, message);
  if (code === "42501") return new RestoreError("Only somebody who can edit this budget can restore a backup, so nothing was restored.", 403);
  // Something else had the budget for longer than one request may wait.
  if (!started && (code === "57014" || code === "55P03")) return busy();
  // The database gives every refusal a code. Without one, its answer got lost on the way, and it may have gone through.
  return new RestoreError(code || !started ? "We couldn’t restore this backup, and nothing changed. Please try again."
    : "We lost the connection, so we can’t tell whether this backup was restored. Look over your budget, and if it wasn’t, restore it again.");
}

/** What a kind of record needs before it goes back, when it's from an older version of the app. */
function recordsOf(backup: Backup, kind: BackupDataType): Row[] {
  const rows = (backup[kind] ?? []) as Row[];
  if (kind === "automatic_import_setups") return (backup.automatic_import_setups ?? []).map(restoreImportSource);
  if (kind === "queued_imports") {
    const archived = new Set((backup.automatic_import_setups ?? []).map(restoreImportSource).filter(({ source_type }) => source_type === "archived").map(({ id }) => id));
    return rows.map((row) => archived.has(row.import_setup_id as number) ? { ...row, csv_file_name: archivedImportFileName(row.csv_file_name as string) } : row);
  }
  // In older ones, every tag is on the whole purchase.
  if (kind === "transaction_tags") return rows.map((row) => ({ split_id: null, ...row }));
  // Older ones don't say who made a change, and we shouldn't guess.
  return kind.endsWith("_audit") ? rows.map((row) => ({ made_by: null, ...row })) : rows;
}

/** Enough at once for one request. A single record can be big, such as a statement that's waiting for review. */
function inParts(rows: Row[]): Row[][] {
  const parts: Row[][] = [];
  let size = Infinity;
  for (const row of rows) {
    const more = JSON.stringify(row).length;
    if (size + more > 1_000_000 || parts.at(-1)!.length === 1000) { parts.push([]); size = 0; }
    parts.at(-1)!.push(row);
    size += more;
  }
  return parts;
}
