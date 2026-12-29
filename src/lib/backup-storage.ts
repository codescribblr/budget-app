import type { SupabaseClient } from '@supabase/supabase-js';
import { gzip as zlibGzip, gunzip as zlibGunzip } from 'zlib';
import { promisify } from 'util';
import type { AccountBackupData, UserBackupData } from './backup-utils';
import { validateBackupPayload } from './backup-validation';

const gzip = promisify(zlibGzip);
const gunzip = promisify(zlibGunzip);

/** A private bucket. Each budget's files are in a folder named after its id. */
const BACKUP_BUCKET = 'backups';

const compress = (data: object): Promise<Buffer> => gzip(Buffer.from(JSON.stringify(data), 'utf-8'));
const decompress = async (file: Buffer) => JSON.parse((await gunzip(file)).toString('utf-8'));

/**
 * Saves a backup: its file first, then the record of it. `db` is a client that may write to this budget.
 * The file is read back before it's sent, so a backup that's listed can be opened.
 */
export async function saveBackup(db: SupabaseClient, budgetId: number, userId: string, data: AccountBackupData): Promise<{ id: number; created_at: string }> {
  const file = await compress(data);
  const check = validateBackupPayload(await decompress(file));
  if (!check.valid) throw new Error(`Backup validation failed: ${check.error}`);

  const path = `${budgetId}/${Date.now()}-${Math.random().toString(36).substring(2, 15)}.json.gz`;
  const { error: uploadError } = await db.storage.from(BACKUP_BUCKET).upload(path, file, { contentType: 'application/gzip', upsert: false });
  if (uploadError) throw new Error(`Failed to upload backup: ${uploadError.message}`);

  const { data: backup, error } = await db.from('user_backups')
    .insert({ user_id: userId, account_id: budgetId, created_by: userId, storage_path: path, backup_data: null })
    .select('id, created_at').single();
  if (error) {
    await db.storage.from(BACKUP_BUCKET).remove([path]);
    throw error;
  }
  return backup;
}

/** One of this budget's backups, or null when it isn't there. */
export async function openBackup(db: SupabaseClient, budgetId: number, id: number): Promise<UserBackupData | null> {
  const { data: backup, error } = await db.from('user_backups').select('storage_path, backup_data').eq('id', id).eq('account_id', budgetId).maybeSingle();
  if (error) throw error;
  // Older ones are kept in the record itself.
  if (!backup?.storage_path) return backup?.backup_data ?? null;
  const { data: file, error: downloadError } = await db.storage.from(BACKUP_BUCKET).download(backup.storage_path);
  if (downloadError) throw new Error(`Failed to download backup: ${downloadError.message}`);
  return decompress(Buffer.from(await file.arrayBuffer()));
}

/** Deletes one of this budget's backups. False when it isn't there. */
export async function deleteBackup(db: SupabaseClient, budgetId: number, id: number): Promise<boolean> {
  const { data: backup, error } = await db.from('user_backups').select('storage_path').eq('id', id).eq('account_id', budgetId).maybeSingle();
  if (error) throw error;
  if (!backup) return false;
  if (backup.storage_path) {
    // A file that stays behind isn't listed anywhere, so it doesn't stop the record from going.
    const { error: removeError } = await db.storage.from(BACKUP_BUCKET).remove([backup.storage_path]);
    if (removeError) console.error('Error deleting backup from storage:', removeError);
  }
  const { error: deleteError } = await db.from('user_backups').delete().eq('id', id).eq('account_id', budgetId);
  if (deleteError) throw deleteError;
  return true;
}
