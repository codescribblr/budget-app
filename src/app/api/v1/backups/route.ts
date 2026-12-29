import { NextResponse } from 'next/server';
import { withExternalApi, externalApiData } from '@/lib/external-api/handler';
import { exportAccountDataForAccount } from '@/lib/backup-utils';
import { saveBackup } from '@/lib/backup-storage';
import { getExternalDb } from '@/lib/external-api/query-helpers';
import { stripExternalApiExportData } from '@/lib/external-api/sanitize-export';
import { getUserSubscription, isPremiumUser } from '@/lib/subscription-utils';

export const GET = withExternalApi('backup', async (_request, context) => {
  const supabase = getExternalDb();
  const { data: backups, error } = await supabase
    .from('user_backups')
    .select('id, created_at, storage_path')
    .eq('account_id', context.budgetAccountId)
    .order('created_at', { ascending: false });

  if (error) throw error;

  const subscription = await getUserSubscription(context.budgetAccountId);

  return NextResponse.json(
    externalApiData(
      {
        backups: backups ?? [],
        isPremium: isPremiumUser(subscription),
      },
      context
    )
  );
});

export const POST = withExternalApi('backup', async (_request, context) => {
  const supabase = getExternalDb();
  const backupData = stripExternalApiExportData(
    await exportAccountDataForAccount(context.budgetAccountId, context.createdBy)
  );
  const backup = await saveBackup(supabase, context.budgetAccountId, context.createdBy, backupData);

  return NextResponse.json(externalApiData({ backup }, context), { status: 201 });
});
