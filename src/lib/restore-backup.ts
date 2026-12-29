import { archivedImportFileName, restoreImportSource } from "./automatic-imports/archive";
import { getTypesCovered, getTypesPresentInBackup, typesToReplace, type BackupDataType } from "./backup-data-types";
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
  /** With none, or with everything in the backup, the budget goes back to how it was. */
  selected?: BackupDataType[];
  /** What another budget has now, so it isn't brought back here too. */
  leaveOut?: LeaveOut;
  /** The budget keeps its own net worth history from this day on. */
  keepFrom?: string;
}

/** Bank connections come back last, by themselves. The other two are part of the settings. */
const notRecords: BackupDataType[] = ["plaid_connections", "income_settings", "pre_tax_deductions"];

/**
 * Puts a backup's records back in a budget: all of them, or none when something goes wrong. The restore is in migration 199,
 * which also checks that this person can edit the budget.
 */
export async function restoreBackup(budgetId: number, personId: string, saved: UserBackupData, { selected, leaveOut, keepFrom }: RestoreOptions = {}): Promise<void> {
  const db = createServiceRoleClient();
  const whole: Backup = saved, backup = leaveOut ? withoutMoved(whole, leaveOut) : whole;
  const kinds = typesToReplace(selected, getTypesPresentInBackup(whole), getTypesCovered(whole));

  // A bank connection only works in the budget it was made in. When it can't be opened, that has to come out before anything changes.
  let banks: ReturnType<typeof openBackup> = null;
  if (kinds.includes("plaid_connections") && whole.plaid_connections?.length && (!whole.account || whole.account.id === budgetId)) {
    const { data, error } = await db.from("budget_accounts").select("owner_id").eq("id", budgetId).single();
    if (error) throw notRestored(error);
    try {
      banks = openBackup(budgetId, data.owner_id, whole.plaid_connections);
    } catch (error) {
      console.error("Couldn’t open a backup’s bank connections:", (error as Error).message);
      throw new RestoreError("We couldn’t open the bank connections in this backup, so nothing was restored. Untick “Plaid connections”, then try again.", 400);
    }
  }

  const id = crypto.randomUUID();
  const parts = kinds.filter((kind) => !notRecords.includes(kind)).flatMap((kind) =>
    inParts(recordsOf(backup, kind)).map((rows, part) => ({ restore_id: id, budget_account_id: budgetId, kind, part, rows })));
  let now: { accounts: Record<string, number>; cards: Record<string, number> } | { problem: "busy" };
  try {
    for (const some of chunkValues(parts, 4)) for (const { error } of await Promise.all(some.map((part) => db.from("restore_parts").insert(part)))) if (error) throw error;
    const { data, error } = await db.rpc("restore_backup", {
      p_restore: id, p_budget: budgetId, p_person: personId, p_kinds: kinds, p_rows: parts.reduce((sum, { rows }) => sum + rows.length, 0),
      p_file: { id: whole.account?.id, created_at: whole.account?.created_at, created_by: whole.created_by }, p_paid: PREMIUM_FEATURES, p_keep_from: keepFrom ?? null,
    });
    if (error) throw error;
    now = data;
  } catch (error) {
    // The restore empties these itself when it works.
    await db.from("restore_parts").delete().eq("restore_id", id);
    throw notRestored(error as { code?: string; message?: string });
  }
  if ("problem" in now) throw new RestoreError("This budget is being updated right now, so nothing was restored. Wait a minute, then try again.", 409);

  if (!banks) return;
  const ids = (saved: Record<string, number>) => new Map(Object.entries(saved).map(([was, is]) => [Number(was), is]));
  try {
    await restorePlaid(budgetId, banks, ids(now.accounts), ids(now.cards));
  } catch (error) {
    console.error("Couldn’t restore a backup’s bank connections:", (error as Error).message);
    throw new RestoreError("Your backup is back, except where its bank connections left off, so transactions from since then may be missing. Restore it again to fix that.");
  }
}

/** Without the details, which can have somebody's records in them. */
function notRestored({ code, message }: { code?: string; message?: string }): RestoreError {
  console.error("Couldn’t restore a backup:", code, message);
  if (code === "42501") return new RestoreError("Only somebody who can edit this budget can restore a backup, so nothing was restored.", 403);
  // The database gives every refusal a code. Without one, its answer got lost on the way, and it may have gone through.
  return new RestoreError(code ? "We couldn’t restore this backup, and nothing changed. Please try again."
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
