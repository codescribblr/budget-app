import { NextResponse } from 'next/server';
import { externalApiData } from '@/lib/external-api/handler';
import { externalApiIdRoute } from '@/lib/external-api/resource-routes';
import { ExternalApiNotFoundError, getExternalDb } from '@/lib/external-api/query-helpers';
import { stripExternalApiExportData } from '@/lib/external-api/sanitize-export';
import { deleteBackup, openBackup } from '@/lib/backup-storage';

export const GET = externalApiIdRoute('backup', async (_request, context, id) => {
  const backup = await openBackup(getExternalDb(), context.budgetAccountId, id);
  if (!backup) throw new ExternalApiNotFoundError('Backup not found');
  return NextResponse.json(externalApiData(stripExternalApiExportData(backup), context));
});

export const DELETE = externalApiIdRoute('backup', async (_request, context, id) => {
  if (!(await deleteBackup(getExternalDb(), context.budgetAccountId, id))) throw new ExternalApiNotFoundError('Backup not found');
  return NextResponse.json(externalApiData({ success: true }, context));
});
