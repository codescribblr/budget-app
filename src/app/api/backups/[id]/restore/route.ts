import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase-queries';
import { getActiveAccountId } from '@/lib/account-context';
import { checkOwnerAccess } from '@/lib/api-helpers';
import { openBackup } from '@/lib/backup-storage';
import { askFirst, readyToRestore } from '@/lib/moved-elsewhere';
import { pickedTypes, restoreBackup, RestoreError } from '@/lib/restore-backup';

/**
 * POST /api/backups/[id]/restore
 * Restore account data from a specific backup
 * Only the budget's owner can. Anyone who can edit it can import a file
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const refused = await checkOwnerAccess();
    if (refused) return refused;

    const { supabase, user } = await getAuthenticatedUser();
    const accountId = await getActiveAccountId();
    if (!accountId) {
      return NextResponse.json({ error: 'No budget is open' }, { status: 400 });
    }

    const { id } = await params;
    const backupId = parseInt(id);

    if (isNaN(backupId)) {
      return NextResponse.json({ error: 'Invalid backup ID' }, { status: 400 });
    }

    const backupData = await openBackup(supabase, accountId, backupId);
    if (!backupData) {
      return NextResponse.json({ error: 'Backup not found' }, { status: 404 });
    }

    // With no body, everything is restored
    const body = await request.json().catch(() => ({}));
    const ready = await readyToRestore(accountId, user.id, backupData, body?.answer ?? {}, pickedTypes(body?.selectedTypes, backupData));
    if ('ask' in ready) return askFirst(ready.ask);

    return NextResponse.json({ success: true, left: await restoreBackup(accountId, user.id, backupData, ready) });
  } catch (error: any) {
    if (error instanceof RestoreError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Error restoring backup:', error);
    
    // Check if this is a permission error
    if (error.message?.includes('Unauthorized') || error.message?.includes('permission') || error.message?.includes('read-only') || error.message?.includes('Viewers can only view')) {
      return NextResponse.json(
        { error: 'Unauthorized: Only budget owners can restore backups.' },
        { status: 403 }
      );
    }
    
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    
    return NextResponse.json(
      { error: error.message || 'Failed to restore backup' },
      { status: 500 }
    );
  }
}
