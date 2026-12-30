import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import type { UserBackupData } from '@/lib/backup-utils';
import { validateBackupJsonString, validateBackupPayload } from '@/lib/backup-validation';
import { checkWriteAccess } from '@/lib/api-helpers';
import { getActiveAccountId } from '@/lib/account-context';
import { askFirst, readyToRestore } from '@/lib/moved-elsewhere';
import { pickedTypes, restoreBackup, RestoreError } from '@/lib/restore-backup';
import type { RestoreAnswer } from '@/lib/restore-check';

/** What a form sends along with the file. */
function fromField(form: FormData, name: string) {
  const value = form.get(name);
  try {
    return value ? JSON.parse(String(value)) : undefined;
  } catch {
    throw new RestoreError(`“${name}” has to be JSON.`, 400);
  }
}

async function parseImportRequest(request: Request): Promise<{
  backupData: UserBackupData;
  selectedTypes?: unknown;
  answer?: Partial<RestoreAnswer>;
}> {
  const contentType = request.headers.get('content-type') || '';

  if (contentType.includes('multipart/form-data')) {
    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new Error('Missing backup file');
    }

    const fileContent = await file.text();
    const validation = validateBackupJsonString(fileContent);
    if (!validation.valid) {
      throw new Error(validation.error);
    }

    return {
      backupData: validation.backup as UserBackupData,
      selectedTypes: fromField(formData, 'selectedTypes'),
      answer: fromField(formData, 'answer'),
    };
  }

  const bodyText = await request.text();
  if (!bodyText.trim()) {
    throw new Error('Request body is empty');
  }

  let body: { backupData?: UserBackupData; selectedTypes?: unknown; answer?: Partial<RestoreAnswer> };
  try {
    body = JSON.parse(bodyText);
  } catch {
    const validation = validateBackupJsonString(bodyText);
    if (!validation.valid) {
      throw new Error(validation.error);
    }
    return { backupData: validation.backup as UserBackupData };
  }

  const backupCandidate = body.backupData ?? body;
  const validation = validateBackupPayload(backupCandidate);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  return {
    backupData: validation.backup as UserBackupData,
    selectedTypes: body.selectedTypes,
    answer: body.answer,
  };
}

/**
 * POST /api/backups/import
 * Import account data from an uploaded backup file
 * Account owners and editors can import backups
 */
export async function POST(request: Request) {
  try {
    const writeCheck = await checkWriteAccess();
    if (writeCheck) return writeCheck;

    const { user } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) return NextResponse.json({ error: 'No budget is open' }, { status: 400 });

    const { backupData, selectedTypes, answer } = await parseImportRequest(request);

    const ready = await readyToRestore(accountId, user.id, backupData, answer ?? {}, pickedTypes(selectedTypes, backupData));
    if ('ask' in ready) return askFirst(ready.ask);

    return NextResponse.json({ success: true, left: await restoreBackup(accountId, user.id, backupData, ready) });
  } catch (error: any) {
    if (error instanceof RestoreError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Error importing backup:', error);

    if (
      error.message?.includes('Invalid backup') ||
      error.message?.includes('Backup file') ||
      error.message?.includes('Missing backup') ||
      error.message?.includes('Request body is empty')
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    if (
      error.message?.includes('Unauthorized') ||
      error.message?.includes('permission') ||
      error.message?.includes('read-only') ||
      error.message?.includes('Viewers can only view')
    ) {
      return NextResponse.json(
        { error: 'Unauthorized: Only budget owners and editors can import backups.' },
        { status: 403 }
      );
    }

    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    return NextResponse.json(
      { error: error.message || 'Failed to import backup' },
      { status: 500 }
    );
  }
}
