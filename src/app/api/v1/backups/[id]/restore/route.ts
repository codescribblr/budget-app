import { NextResponse } from 'next/server';
import { externalApiData } from '@/lib/external-api/handler';
import { externalApiIdRoute } from '@/lib/external-api/resource-routes';
import { ExternalApiNotFoundError, ExternalApiValidationError, getExternalDb } from '@/lib/external-api/query-helpers';
import { importAccountDataForAccount } from '@/lib/backup-utils';
import type { UserBackupData } from '@/lib/backup-utils';
import { openBackup } from '@/lib/backup-storage';
import { stripExternalApiExportData } from '@/lib/external-api/sanitize-export';
import { askFirst, readyToRestore } from '@/lib/moved-elsewhere';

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
  if ('ask' in ready) return askFirst(ready.ask);

  await importAccountDataForAccount(context.budgetAccountId, context.createdBy, backupData, { leaveOut: ready.leaveOut });

  return NextResponse.json(externalApiData({ success: true }, context));
});
