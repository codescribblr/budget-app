import { NextResponse } from 'next/server';
import { externalApiJsonError } from '@/lib/external-api/errors';
import { externalApiData } from '@/lib/external-api/handler';
import { externalApiIdRoute } from '@/lib/external-api/resource-routes';
import { ExternalApiNotFoundError, ExternalApiValidationError, getExternalDb } from '@/lib/external-api/query-helpers';
import type { UserBackupData } from '@/lib/backup-utils';
import { openBackup } from '@/lib/backup-storage';
import { stripExternalApiExportData } from '@/lib/external-api/sanitize-export';
import { askFirst, readyToRestore } from '@/lib/moved-elsewhere';
import { restoreBackup, RestoreError } from '@/lib/restore-backup';

export const POST = externalApiIdRoute('backup', async (request, context, id) => {
  const confirm = request.headers.get('x-confirm-action');
  if (confirm !== 'restore-backup') {
    throw new ExternalApiValidationError(
      'Restore requires header X-Confirm-Action: restore-backup'
    );
  }

  const saved = await openBackup(getExternalDb(), context.budgetAccountId, id);
  if (!saved) throw new ExternalApiNotFoundError('Backup not found');
  const backupData = stripExternalApiExportData(saved) as UserBackupData;

  const { answer } = (await request.json().catch(() => null)) ?? {};
  const ready = await readyToRestore(context.budgetAccountId, context.createdBy, backupData, answer ?? {});
  // A key only knows its own budget, so it isn't told what the other one is called.
  if ('ask' in ready) return askFirst({ ...ready.ask, elsewhere: ready.ask.elsewhere.map((record) => ({ ...record, budget: null })) });

  try {
    const left = await restoreBackup(context.budgetAccountId, context.createdBy, backupData, ready);
    return NextResponse.json(externalApiData({ success: true, left }, context));
  } catch (error) {
    if (error instanceof RestoreError) return externalApiJsonError('restore_failed', error.message, error.status);
    throw error;
  }
});
